import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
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
import { useRequestAnalysis } from '@/data/analysis';
import {
  type ApiMaterial,
  type FileSource,
  fileSize,
  isAnalysing,
  type Refused,
  useForgetPicked,
  useMaterials,
  usePicked,
  usePickFiles,
  useRemoveMaterial,
  useUploadPicked,
  useUploadProgress,
} from '@/data/materials';
import { isQuotaError, refreshSubscription, useSubscription } from '@/data/subscription';
import { filesLabel, topicKeys, useTopic } from '@/data/topics';
import { usePalette } from '@/hooks/use-theme';
import { ApiError, errorMessage } from '@/lib/api';
import { authClient } from '@/lib/auth';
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

/** Analysis sends files to a third party: say so, plainly, before the tap that does it (§6). */
const ANALYSIS_CONSENT =
  'Analysing sends these files to Claude, Anthropic’s AI, to find their sections and concepts. Only the files listed under Uploaded go; nothing else leaves.';

/**
 * Add materials. Every file shows where it is: on this device, on its way,
 * uploaded, or analysed. That is how the privacy promise is kept (CLAUDE.md
 * §8d), so picking, uploading and analysing are three separate taps, never one.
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
  // Never asked yet. A failed file is asked again from its own row, beside its fix.
  const toAnalyse = uploaded.filter((m) => m.status === null);
  const working = uploaded.filter(isAnalysing);
  const ready = uploaded.filter((m) => m.status === 'ready');
  const analyse = useRequestAnalysis(id);

  // When the last file finishes, Home and the topic learn of it without waiting for a refocus.
  const queryClient = useQueryClient();
  const userId = authClient.useSession().data?.user.id;
  const wasWorking = useRef(false);
  useEffect(() => {
    const now = working.length > 0;
    if (wasWorking.current && !now) {
      void queryClient.invalidateQueries({ queryKey: topicKeys.all(userId) });
      // The pages read now count against the free allowance.
      void refreshSubscription(queryClient, userId);
    }
    wasWorking.current = now;
  }, [working.length, queryClient, userId]);

  const seeFound = () => router.push({ pathname: '/topic/[id]/analysis', params: { id } });
  const pages = useSubscription().data?.limits.pages;
  // Free's pages already used: said before the tap, not after it (§7).
  const pagesFull = !!pages && pages.max !== null && pages.used >= pages.max;

  const footer =
    toAnalyse.length > 0 ? (
      <View style={{ gap: 10 }}>
        <Txt size={12.5} lh={18} color={p.dim} style={{ textAlign: 'center' }}>
          {ANALYSIS_CONSENT}
        </Txt>
        {pages && pages.max !== null ? (
          // The free allowance, before it is met (§7): pages are only known once a file is read.
          <Txt role="mono" size={10.5} tracking={0.6} color={p.dim} style={{ textAlign: 'center' }}>
            {`ON FREE · ${pages.used} OF ${pages.max} PAGES USED`}
          </Txt>
        ) : null}
        <PrimaryButton
          label={
            pagesFull
              ? 'Free’s pages are used'
              : analyse.isPending
                ? 'Sending for analysis'
                : `Analyse ${filesLabel(toAnalyse.length)}`
          }
          disabled={pagesFull || analyse.isPending}
          onPress={() => analyse.mutate(toAnalyse.map((m) => m.id))}
        />
        {pagesFull ? <SeePlus /> : null}
      </View>
    ) : working.length > 0 ? (
      <PrimaryButton label={`Analysing ${filesLabel(working.length)}`} disabled />
    ) : ready.length > 0 ? (
      <PrimaryButton label="See what we found" onPress={seeFound} />
    ) : undefined;

  const header = (
    <Header title="Add materials" subtitle={title} onBack={() => goBack({ pathname: '/topic/[id]', params: { id } })} />
  );

  return (
    // Analysis is the third consent, and it costs money: never folded into Upload (§6).
    <PageScreen header={header} footer={footer}>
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
      {analyse.isError ? <Notice text={errorMessage(analyse.error)} onDismiss={() => analyse.reset()} /> : null}
      {isQuotaError(analyse.error) && !pagesFull ? <SeePlus /> : null}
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

/** How far along each analysis step is, for the ring: the steps, not a measured percentage. */
const STEP: Record<'queued' | 'reading' | 'mapping', { share: number; label: string }> = {
  queued: { share: 0.12, label: 'Waiting to be analysed' },
  reading: { share: 0.4, label: 'Reading' },
  mapping: { share: 0.75, label: 'Mapping sections and concepts' },
};

/** "12 pages", "1 slide". */
const pagesLabel = (m: ApiMaterial) => {
  const n = m.pageCount ?? 0;
  const unit = m.mimeType?.includes('presentationml') ? 'slide' : 'page';
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
};

/**
 * A file Padayon has, and how far its analysis has got. A failed one shows
 * the fix and can be asked again. Removing it deletes it from the topic and
 * from storage, after a second tap.
 */
function UploadedRow({ topicId, material }: { topicId: string; material: ApiMaterial }) {
  const p = usePalette();
  const remove = useRemoveMaterial(topicId);
  const retry = useRequestAnalysis(topicId);
  const [confirming, setConfirming] = useState(false);
  const name = material.fileName ?? 'Untitled file';
  const size = material.sizeBytes ? fileSize(material.sizeBytes) : '';
  const status = material.status;
  const failed = status === 'failed';
  const step = status === 'queued' || status === 'reading' || status === 'mapping' ? STEP[status] : undefined;

  const meta =
    status === 'ready'
      ? `Analysed · ${pagesLabel(material)}`
      : failed
        ? 'Couldn’t analyse this file'
        : step
          ? step.label
          : `Uploaded · ${size} · not analysed`;

  return (
    <Card style={{ borderRadius: Radius.md, padding: 14, gap: 10, backgroundColor: failed ? p.flareSoft : p.card }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        {step ? (
          <ProgressRing value={step.share} size={44} stroke={4} color={p.ink}>
            <Icon name="file" size={18} color={p.dim} />
          </ProgressRing>
        ) : (
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: failed ? 'transparent' : p.soft,
              borderWidth: failed ? 1 : 0,
              borderColor: p.flare,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <Icon name={failed ? 'close' : 'check'} size={18} color={failed ? p.flare : p.ink} />
          </View>
        )}
        <View style={{ flex: 1, gap: 3 }}>
          <Txt role="bodySemi" size={14} numberOfLines={1}>
            {name}
          </Txt>
          <Txt role="mono" size={10.5} color={failed ? p.flare : step ? p.dim : p.ink}>
            {meta}
          </Txt>
        </View>
        {failed ? (
          <RowButton
            label={retry.isPending ? 'Sending' : 'Try again'}
            onPress={() => retry.mutate([material.id])}
            disabled={retry.isPending}
          />
        ) : null}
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
      {failed && material.failMessage ? (
        <Txt size={13} lh={18}>
          {material.failMessage}
        </Txt>
      ) : null}
      {retry.isError ? (
        <Txt size={13} lh={18} color={p.flare} accessibilityRole="alert">
          {errorMessage(retry.error)}
        </Txt>
      ) : null}
      {(failed && material.failCode === 'free_pages') || isQuotaError(retry.error) ? <SeePlus inline /> : null}
      {remove.isError ? (
        <Txt size={13} lh={18} color={p.flare} accessibilityRole="alert">
          {errorMessage(remove.error)}
        </Txt>
      ) : null}
    </Card>
  );
}

/** The way to Plus, beside a refusal that Free's page allowance caused. */
function SeePlus({ inline = false }: { inline?: boolean }) {
  const p = usePalette();
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/subscribe', params: { reason: 'pages' } })}
      accessibilityRole="button"
      hitSlop={6}
      style={{ alignSelf: inline ? 'flex-start' : 'center', paddingVertical: 4, paddingHorizontal: inline ? 0 : 22 }}>
      <Txt role="bodySemi" size={13.5} color={p.ink}>
        See Plus, for unlimited pages
      </Txt>
    </Pressable>
  );
}
