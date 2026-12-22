import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';

import {
  Card,
  GhostButton,
  Header,
  Icon,
  type IconName,
  LoadError,
  Loading,
  PageScreen,
  PrimaryButton,
  ProgressRing,
  SectionHead,
  Txt,
} from '@/components/pad';
import { Radius } from '@/constants/theme';
import {
  type ApiMaterial,
  type FileSource,
  fileSize,
  type Refused,
  useForgetPicked,
  useMaterials,
  usePicked,
  usePickFiles,
  useRemoveMaterial,
  useUploadPicked,
  useUploadProgress,
} from '@/data/materials';
import { filesLabel, useTopic } from '@/data/topics';
import { usePalette } from '@/hooks/use-theme';
import { ApiError, errorMessage } from '@/lib/api';
import { goBack } from '@/lib/navigation';
import { CameraDenied } from '@/lib/pick';
import { type PickedFile, SendError } from '@/lib/picked-files';

/** Where files come from. Link and Paste text need the server to fetch or store text, and come later. */
const SOURCES: { label: string; icon: IconName; source?: FileSource }[] = [
  { label: 'PDF', icon: 'file', source: 'pdf' },
  { label: 'Slides', icon: 'slides', source: 'slides' },
  { label: 'Scan notes', icon: 'scan', source: 'scan_notes' },
  { label: 'Photo', icon: 'camera', source: 'photo' },
  { label: 'Link', icon: 'link' },
  { label: 'Paste text', icon: 'text' },
];

/** "on this phone" on a phone; a browser keeps picked files only in the open tab. */
const HERE = Platform.OS === 'web' ? 'in this browser tab' : 'on this phone';

/** GhostButton fills a row by default; on these cards it is a compact pill. */
const COMPACT = { alignSelf: 'flex-start', flex: 0, paddingHorizontal: 16, paddingVertical: 8 } as const;

/** What to say when something here fails: our own plain messages, or the API's. */
function problemText(error: unknown): string {
  return error instanceof SendError || error instanceof CameraDenied ? error.message : errorMessage(error);
}

/**
 * Add materials. Every file shows where it is: on this device, on its way,
 * or uploaded. That is how the privacy promise is kept (CLAUDE.md §8d), so
 * picking, uploading and analysing are three separate taps, never one.
 */
export default function Materials() {
  const p = usePalette();
  const { id } = useLocalSearchParams<{ id: string }>();
  const title = useTopic(id).data?.name ?? '';
  const materials = useMaterials(id);
  const picked = usePicked(id);
  const pick = usePickFiles(id);
  const [refused, setRefused] = useState<Refused[]>([]);

  const onPick = (source: FileSource) => {
    setRefused([]);
    pick.mutate(source, { onSuccess: (result) => setRefused(result.refused) });
  };

  const uploaded = materials.data ?? [];
  const onDevice = picked.data ?? [];
  const nothingYet = uploaded.length === 0 && onDevice.length === 0;

  const header = (
    <Header title="Add materials" subtitle={title} onBack={() => goBack({ pathname: '/topic/[id]', params: { id } })} />
  );

  return (
    <PageScreen
      header={header}
      footer={
        uploaded.length > 0 ? (
          // Analysis is the third consent, and it costs money: never folded into Upload (§6).
          <PrimaryButton label="Analysis opens in the next update" disabled />
        ) : undefined
      }>
      <View style={{ gap: 12 }}>
        <SectionHead title="Add from" />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 10, paddingHorizontal: 20, paddingVertical: 4 }}>
          {SOURCES.map((s) => {
            const source = s.source;
            const enabled = !!source && !pick.isPending;
            return (
              <Pressable
                key={s.label}
                disabled={!enabled}
                onPress={source ? () => onPick(source) : undefined}
                accessibilityRole="button"
                accessibilityLabel={source ? `Add from ${s.label}` : `${s.label}, coming soon`}
                accessibilityState={{ disabled: !enabled }}
                style={({ pressed }) => ({
                  width: 92,
                  height: 96,
                  borderRadius: Radius.sm,
                  backgroundColor: p.card,
                  borderWidth: 1,
                  borderColor: p.line,
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 9,
                  opacity: !source ? 0.5 : pressed ? 0.8 : 1,
                })}>
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 20,
                    backgroundColor: p.soft,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  <Icon name={s.icon} size={20} color={source ? p.ink : p.dim} />
                </View>
                <Txt role="bodyMedium" size={12.5}>
                  {s.label}
                </Txt>
                {!source ? (
                  <Txt role="mono" size={9.5} color={p.dim} style={{ marginTop: -6 }}>
                    SOON
                  </Txt>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>
        <Txt size={12.5} lh={18} color={p.dim} style={{ paddingHorizontal: 22 }}>
          {`Picking a file keeps it ${HERE}. It leaves only when you tap Upload, and nothing is analysed until you ask.`}
        </Txt>
      </View>

      {pick.isError ? <Notice text={problemText(pick.error)} onDismiss={() => pick.reset()} /> : null}
      {refused.length > 0 ? (
        <Notice
          text={refused.map((r) => `${r.name}: ${r.problem}`).join('\n')}
          onDismiss={() => setRefused([])}
        />
      ) : null}

      {onDevice.length > 0 ? (
        <View style={{ gap: 12 }}>
          <SectionHead title={Platform.OS === 'web' ? 'In this browser tab' : 'On this phone'} meta={filesLabel(onDevice.length)} />
          <View style={{ paddingHorizontal: 20, gap: 10 }}>
            {onDevice.map((file) => (
              <PickedRow key={file.id} topicId={id} file={file} />
            ))}
          </View>
        </View>
      ) : null}

      <View style={{ gap: 12 }}>
        <SectionHead title="Uploaded" meta={materials.isSuccess ? filesLabel(uploaded.length) : undefined} />
        {materials.isError ? (
          <LoadError message={errorMessage(materials.error)} onRetry={() => materials.refetch()} />
        ) : materials.isPending ? (
          <Loading label="Loading your files" />
        ) : (
          <View style={{ paddingHorizontal: 20, gap: 10 }}>
            {uploaded.map((material) => (
              <UploadedRow key={material.id} topicId={id} material={material} />
            ))}
            {nothingYet ? (
              <Pressable
                onPress={() => router.replace('/')}
                style={{
                  borderRadius: Radius.md,
                  borderWidth: 1,
                  borderStyle: 'dashed',
                  borderColor: p.line,
                  padding: 16,
                  alignItems: 'center',
                  gap: 4,
                }}>
                <Txt size={13.5} color={p.dim} style={{ textAlign: 'center' }}>
                  Nothing uploaded yet. Pick a handout, slides or a photo of your notes above.
                </Txt>
                <Txt role="bodySemi" size={13} color={p.ink}>
                  I don&apos;t have materials yet
                </Txt>
              </Pressable>
            ) : uploaded.length === 0 ? (
              <Txt size={13} color={p.dim}>
                Nothing uploaded yet. Tap Upload on a file above to send it.
              </Txt>
            ) : null}
          </View>
        )}
      </View>
    </PageScreen>
  );
}

/** Something went wrong with picking. Coral, because it is a failure the student has to act on. */
function Notice({ text, onDismiss }: { text: string; onDismiss: () => void }) {
  const p = usePalette();
  return (
    <Card
      style={{
        marginHorizontal: 20,
        borderRadius: Radius.md,
        padding: 14,
        gap: 10,
        backgroundColor: p.flareSoft,
      }}>
      <Txt size={13} lh={19} accessibilityRole="alert">
        {text}
      </Txt>
      <GhostButton label="OK" onPress={onDismiss} style={COMPACT} />
    </Card>
  );
}

/** A small pill button for a row's main action. */
function RowButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  const p = usePalette();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => ({
        borderRadius: 999,
        backgroundColor: p.ink,
        paddingVertical: 8,
        paddingHorizontal: 14,
        opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
      })}>
      <Txt role="bodySemi" size={12.5} color="#fff">
        {label}
      </Txt>
    </Pressable>
  );
}

/** A file still only on this device: Upload sends it, ✕ deletes it from here. */
function PickedRow({ topicId, file }: { topicId: string; file: PickedFile }) {
  const p = usePalette();
  const upload = useUploadPicked(topicId);
  const forget = useForgetPicked(topicId);
  // From outside the screen: an upload started before the student left and
  // came back is still shown, and still blocks Upload and ✕.
  const inFlight = useUploadProgress(file);
  const sending = inFlight !== undefined;
  const progress = inFlight ?? 0;
  const failed = upload.isError && !sending;
  // The server read the bytes and refused them: the same file would fail the
  // same way, so the row offers only removing it, beside the fix to make.
  const refused =
    upload.error instanceof ApiError && ['wrong_type', 'too_large', 'upload_incomplete'].includes(upload.error.code);
  const send = () => upload.mutate(file);

  const meta = file.missing
    ? 'Cleared from this phone'
    : sending
      ? `Uploading · ${Math.round(progress * 100)}%`
      : `${HERE.charAt(0).toUpperCase()}${HERE.slice(1)} · ${fileSize(file.size)}`;

  return (
    <Card
      style={{
        borderRadius: Radius.md,
        padding: 14,
        gap: 10,
        backgroundColor: failed || file.missing ? p.flareSoft : p.card,
      }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <ProgressRing value={sending ? progress : 0} size={44} stroke={4} color={p.ink}>
          <Icon name={file.sourceType === 'photo' || file.sourceType === 'scan_notes' ? 'image' : 'file'} size={18} color={p.dim} />
        </ProgressRing>
        <View style={{ flex: 1, gap: 3 }}>
          <Txt role="bodySemi" size={14} numberOfLines={1}>
            {file.name}
          </Txt>
          <Txt role="mono" size={10.5} color={file.missing ? p.flare : p.dim}>
            {meta}
          </Txt>
        </View>
        {!file.missing && !refused ? (
          <RowButton label={failed ? 'Try again' : sending ? 'Uploading' : 'Upload'} onPress={send} disabled={sending} />
        ) : null}
        <Pressable
          onPress={() => forget.mutate(file)}
          disabled={sending}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${file.name}, kept ${HERE}`}>
          <Icon name="close" size={18} color={p.dim} />
        </Pressable>
      </View>
      {file.missing ? (
        <Txt size={13} lh={18}>
          The system cleared it to free up space. Pick it again to upload it.
        </Txt>
      ) : failed ? (
        <Txt size={13} lh={18} accessibilityRole="alert">
          {problemText(upload.error)}
        </Txt>
      ) : null}
    </Card>
  );
}

/** A file Padayon has. Removing it deletes it from the topic and from storage, after a second tap. */
function UploadedRow({ topicId, material }: { topicId: string; material: ApiMaterial }) {
  const p = usePalette();
  const remove = useRemoveMaterial(topicId);
  const [confirming, setConfirming] = useState(false);
  const name = material.fileName ?? 'Untitled file';

  return (
    <Card style={{ borderRadius: Radius.md, padding: 14, gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: p.soft,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Icon name="check" size={18} color={p.ink} />
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Txt role="bodySemi" size={14} numberOfLines={1}>
            {name}
          </Txt>
          <Txt role="mono" size={10.5} color={p.ink}>
            {`Uploaded · ${material.sizeBytes ? fileSize(material.sizeBytes) : ''} · not analysed`}
          </Txt>
        </View>
        {!confirming ? (
          <Pressable
            onPress={() => setConfirming(true)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Remove ${name}`}>
            <Icon name="trash" size={18} color={p.dim} />
          </Pressable>
        ) : null}
      </View>
      {confirming ? (
        <View style={{ gap: 10 }}>
          <Txt size={13} lh={18}>
            Remove it from this topic? It’s deleted from Padayon too.
          </Txt>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <RowButton
              label={remove.isPending ? 'Removing' : 'Remove'}
              onPress={() => remove.mutate(material.id)}
              disabled={remove.isPending}
            />
            <GhostButton label="Keep it" onPress={() => setConfirming(false)} style={COMPACT} />
          </View>
        </View>
      ) : null}
      {remove.isError ? (
        <Txt size={13} lh={18} color={p.flare} accessibilityRole="alert">
          {errorMessage(remove.error)}
        </Txt>
      ) : null}
    </Card>
  );
}
