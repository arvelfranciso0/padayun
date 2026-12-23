import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Platform, Pressable, View } from 'react-native';

import { Avatar, Header, Icon, PageScreen, SettingsGroup, SettingsRow, Txt } from '@/components/pad';
import { Radius } from '@/constants/theme';
import { usePickedCount, useRemoveAllMaterials, useUploading } from '@/data/materials';
import { summarise, useNotificationPrefs } from '@/data/notifications';
import { clearProfileEdits, useProfile } from '@/data/profile';
import { type ApiSubscription, plusDay, useSubscription } from '@/data/subscription';
import { filesLabel, useTopics } from '@/data/topics';
import { usePalette } from '@/hooks/use-theme';
import { errorMessage } from '@/lib/api';
import { authClient } from '@/lib/auth';
import { attempt, authMessage } from '@/lib/auth-errors';
import { goBack } from '@/lib/navigation';
import { forgetOtherTonights } from '@/data/tonight';
import { forgetOtherUsers } from '@/lib/picked-files';

/**
 * Account: who is signed in, how they sign in, the plan, and where the user's
 * materials are. The profile and sign-in come from the account; the plan and
 * materials counts are real; the plan is still a fixture until milestone 10.
 */
export default function Account() {
  const p = usePalette();
  const profile = useProfile();
  const [loggingOut, setLoggingOut] = useState(false);
  const passwordChanged = usePasswordChanged();
  const [logOutFailure, setLogOutFailure] = useState<string | null>(null);
  const notifications = useNotificationPrefs();

  // Where the student's files are, counted for real: the privacy promise
  // printed below this group is only worth something if these are true.
  const onDevice = usePickedCount().data ?? 0;
  const topics = useTopics();
  const uploaded = (topics.data ?? []).reduce((sum, t) => sum + t.materialCount, 0);
  // Analysis arrives in milestone 6: nothing has been analysed yet.
  const analysed = 0;
  const removeAll = useRemoveAllMaterials();
  const plan = planLabels(useSubscription().data);
  // An upload still going would land after the delete: wait for it.
  const uploading = useUploading();
  const here = Platform.OS === 'web' ? 'this browser tab' : 'this phone';

  const editProfile = () => router.push('/edit-profile');

  // Ends the session on the server. On iOS and Android the Expo client clears
  // the copy in SecureStore before the request goes out, so even offline the
  // phone no longer holds a way back in. The server copy then lapses at its
  // expiry. On web the browser keeps the cookie and only the server can clear
  // it, so a failed sign-out there must not look like a logout: stay here and
  // say so. Then `replace`: back must not return here.
  const logOut = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogOutFailure(null);
    const error = await attempt(() => authClient.signOut());
    setLoggingOut(false);
    if (error && Platform.OS === 'web') {
      setLogOutFailure(`You’re still logged in. ${authMessage(error)}`);
      return;
    }
    clearProfileEdits();
    // Files picked but never uploaded go too: the next person on this phone mustn't find them.
    await forgetOtherUsers(undefined);
    // So does tonight's copy, kept for studying offline.
    await forgetOtherTonights(undefined);
    router.replace('/login');
  };

  const confirmDelete = () => {
    const title = 'Delete all your materials?';
    const body = `This removes ${filesLabel(onDevice)} from ${here} and ${filesLabel(uploaded)} from Padayon. Your topics and deadlines stay.`;
    // React Native's Alert does nothing in a browser.
    if (Platform.OS === 'web') {
      if (window.confirm(`${title}\n\n${body}`)) removeAll.mutate();
      return;
    }
    Alert.alert(title, body, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => removeAll.mutate() },
    ]);
  };

  return (
    <PageScreen header={<Header title="Account" onBack={() => goBack('/')} />} contentStyle={{ gap: 24 }}>
      <View style={{ alignItems: 'center', gap: 12, paddingHorizontal: 22 }}>
        <Pressable onPress={editProfile} accessibilityRole="button" accessibilityLabel="Edit profile">
        <Avatar name={profile.name} photo={profile.photo} size={88} raised />
        </Pressable>
        <View style={{ alignItems: 'center', gap: 4 }}>
          <Txt role="display" size={22} tracking={-0.6}>
            {profile.name}
          </Txt>
          <Txt size={14} color={p.dim}>
            {profile.email}
          </Txt>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View
            style={{
              borderRadius: Radius.pill,
              backgroundColor: p.soft,
              paddingVertical: 7,
              paddingHorizontal: 14,
            }}>
            <Txt role="bodySemi" size={12.5} color={p.ink}>
              {plan.chip}
            </Txt>
          </View>
          <Pressable
            onPress={editProfile}
            accessibilityRole="button"
            style={({ pressed }) => ({
              borderRadius: Radius.pill,
              borderWidth: 1,
              borderColor: p.line,
              backgroundColor: p.card,
              paddingVertical: 6,
              paddingHorizontal: 14,
              opacity: pressed ? 0.75 : 1,
            })}>
            <Txt role="bodySemi" size={12.5}>
              Edit profile
            </Txt>
          </Pressable>
        </View>
      </View>

      {/* Google and Apple join this group once the backend offers them. */}
      <SettingsGroup title="Sign-in">
        <SettingsRow
          icon="key"
          label="Password"
          value={passwordChanged ? `Last changed ${passwordChanged}` : undefined}
          onPress={() => router.push('/change-password')}
          action={{ text: 'Change', onPress: () => router.push('/change-password') }}
        />
      </SettingsGroup>

      <SettingsGroup title="Plan">
        <SettingsRow icon="check" label={plan.label} value={plan.value} chevron onPress={() => router.push('/subscribe')} />
      </SettingsGroup>

      <SettingsGroup title="Your materials">
        <SettingsRow icon="file" label={Platform.OS === 'web' ? 'In this browser tab' : 'On this phone'} value={filesLabel(onDevice)} />
        <SettingsRow icon="scan" label="Uploaded" value={topics.isSuccess ? filesLabel(uploaded) : '…'} />
        <SettingsRow icon="book" label="Analysed" value={filesLabel(analysed)} />
        <SettingsRow
          icon="trash"
          label={removeAll.isPending ? 'Deleting…' : 'Delete all my materials'}
          onPress={removeAll.isPending || uploading ? undefined : confirmDelete}
          chevron
        />
      </SettingsGroup>
      {uploading ? (
        <Txt size={13} lh={18} color={p.dim} style={{ paddingHorizontal: 22, marginTop: -12 }}>
          A file is still uploading. Once it finishes you can delete everything.
        </Txt>
      ) : removeAll.isError ? (
        <Txt size={13} lh={18} color={p.flare} style={{ paddingHorizontal: 22, marginTop: -12 }} accessibilityRole="alert">
          {errorMessage(removeAll.error)}
        </Txt>
      ) : removeAll.isSuccess ? (
        <Txt size={13} lh={18} color={p.ink} style={{ paddingHorizontal: 22, marginTop: -12 }}>
          Deleted. Your topics and deadlines are still here.
        </Txt>
      ) : null}

      <Txt size={12.5} lh={18} color={p.dim} style={{ paddingHorizontal: 22, marginTop: -12 }}>
        Your materials stay on your device unless you ask for them to be analysed.
      </Txt>

      <SettingsGroup title="Study defaults">
        <SettingsRow icon="clock" label="Minutes a night" value="40 min" />
        <SettingsRow icon="moon" label="Rest days" value="Sundays" />
        <SettingsRow
          icon="bell"
          label="Notifications"
          value={summarise(notifications)}
          chevron
          onPress={() => router.push('/notifications')}
        />
      </SettingsGroup>

      <SettingsGroup title="Support">
        <SettingsRow
          icon="help"
          label="Help & support"
          value="Quick answers, or write to us"
          chevron
          onPress={() => router.push('/help')}
        />
        <SettingsRow
          icon="info"
          label="About Padayon"
          value="What the app promises, and version"
          chevron
          onPress={() => router.push('/about')}
        />
      </SettingsGroup>

      <Pressable
        onPress={logOut}
        disabled={loggingOut}
        accessibilityRole="button"
        accessibilityState={{ busy: loggingOut }}
        style={({ pressed }) => ({
          marginHorizontal: 20,
          borderRadius: Radius.pill,
          borderWidth: 1,
          borderColor: p.line,
          backgroundColor: p.card,
          height: 58,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 10,
          opacity: pressed ? 0.8 : 1,
        })}>
        <Icon name="logout" size={20} color={p.text} />
        <Txt role="display" size={15.5}>
          {loggingOut ? 'Logging out…' : 'Log out'}
        </Txt>
      </Pressable>
      {logOutFailure ? (
        <Txt
          size={13}
          lh={18}
          color={p.flare}
          accessibilityLiveRegion="polite"
          style={{ marginHorizontal: 28, marginTop: -8, textAlign: 'center' }}>
          {logOutFailure}
        </Txt>
      ) : null}

      <Pressable
        onPress={() => router.push('/delete-account')}
        accessibilityRole="button"
        hitSlop={8}
        style={({ pressed }) => ({
          alignSelf: 'center',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 7,
          paddingVertical: 6,
          marginTop: -8,
          opacity: pressed ? 0.7 : 1,
        })}>
        <Icon name="trash" size={16} color={p.dim} />
        <Txt size={13.5} color={p.dim}>
          Delete account
        </Txt>
      </Pressable>
    </PageScreen>
  );
}

/**
 * When the password was last set, as "12 Aug": the password sign-in's last
 * change on the account. Read again each time Account comes into view, so it
 * is current after Change password. Nothing while it loads, or if it can't be read.
 */
function usePasswordChanged() {
  const [changed, setChanged] = useState<string | null>(null);

  const refresh = useCallback(() => {
    let live = true;
    authClient
      .listAccounts()
      .then(({ data }) => {
        const password = data?.find((account) => account.providerId === 'credential');
        if (live && password) {
          setChanged(new Date(password.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }));
        }
      })
      .catch(() => {
        // Offline: the row just shows no date.
      });
    return () => {
      live = false;
    };
  }, []);
  useFocusEffect(refresh);

  return changed;
}

/** The plan as Account names it, from padayun-backend: never from the store SDK's own cache (§6). */
function planLabels(sub: ApiSubscription | undefined): { chip: string; label: string; value: string | undefined } {
  if (!sub) return { chip: '…', label: 'Plan', value: undefined };
  if (sub.plan === 'free') {
    const { topics, pages } = sub.limits;
    return {
      chip: 'Free',
      label: 'Free',
      value: `${topics.used} of ${topics.max} topic${topics.max === 1 ? '' : 's'} · ${pages.used} of ${pages.max} pages`,
    };
  }
  const plus = sub.plus!;
  const when = plus.expiresAt ? plusDay(plus.expiresAt) : null;
  const trial = plus.periodType === 'trial';
  return {
    chip: trial ? 'Plus · free trial' : 'Plus',
    label: 'Plus',
    value: plus.billingIssue
      ? 'Payment needs attention'
      : !when
        ? 'No end date'
        : trial
          ? `Trial ends ${when}`
          : plus.willRenew
            ? `Renews ${when}`
            : `Ends ${when}`,
  };
}
