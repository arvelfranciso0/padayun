import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Linking, Platform, Pressable, View } from 'react-native';

import { Avatar, Header, Icon, PageScreen, PrimaryButton, Txt, type IconName } from '@/components/pad';
import { AuthField, EMAIL, type TextInputHandle } from '@/components/pad/auth-screen';
import { Radius } from '@/constants/theme';
import { useProfile, useUpdateProfile } from '@/data/profile';
import { usePalette } from '@/hooks/use-theme';
import { authClient } from '@/lib/auth';
import { attempt, authMessage } from '@/lib/auth-errors';
import { goBack } from '@/lib/navigation';

type Field = 'name' | 'preferredName' | 'email';

/** Square crop on both platforms: iOS always crops square; Android takes the aspect and an oval guide. */
const CROP: ImagePicker.ImagePickerOptions = {
  mediaTypes: ['images'],
  allowsEditing: true,
  aspect: [1, 1],
  shape: 'oval',
  quality: 0.7,
};

/**
 * Edit profile: photo, name, what Home calls you, and email. Names save to the
 * account at once (`updateUser`). The photo stays on this phone. A new email
 * goes through Change email, and only takes over once a code sent to it is
 * confirmed, so a typo can never lock someone out of their account.
 */
export default function EditProfile() {
  const p = usePalette();
  const profile = useProfile();
  const updateProfile = useUpdateProfile();

  const [values, setValues] = useState<Record<Field, string>>({
    name: profile.name,
    preferredName: profile.preferredName,
    email: profile.email,
  });
  const [photo, setPhoto] = useState(profile.photo);
  const [photoNote, setPhotoNote] = useState<{ text: string; settings?: boolean } | null>(null);
  const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const preferredRef = useRef<TextInputHandle>(null);
  const emailRef = useRef<TextInputHandle>(null);

  const set = (field: Field) => (text: string) => {
    setValues((v) => ({ ...v, [field]: text }));
    setFailure(null);
  };
  const blur = (field: Field) => () => setTouched((t) => ({ ...t, [field]: true }));

  const name = values.name.trim();
  const preferredName = values.preferredName.trim();
  const email = values.email.trim();

  const errors: Partial<Record<Field, string>> = {};
  if (name.length < 2) errors.name = 'Enter your name.';
  if (!preferredName) errors.preferredName = 'Tell us what to call you.';
  if (!EMAIL.test(email)) errors.email = email ? 'That email looks incomplete, like name@school.edu.' : 'Enter your email.';

  const shown = (field: Field) => (submitted || touched[field] ? errors[field] : undefined);
  const valid = Object.keys(errors).length === 0;

  const emailChanged = email.toLowerCase() !== profile.email.toLowerCase();
  const namesChanged = name !== profile.name || preferredName !== profile.preferredName;
  const dirty = namesChanged || emailChanged || photo !== profile.photo;

  const choosePhoto = async () => {
    setPhotoNote(null);
    try {
      // The system photo picker needs no permission: it hands back only the one photo chosen.
      const result = await ImagePicker.launchImageLibraryAsync(CROP);
      if (!result.canceled) setPhoto(result.assets[0].uri);
    } catch {
      setPhotoNote({ text: 'Your photos didn’t open. Try again, or take a new one instead.' });
    }
  };

  const takePhoto = async () => {
    setPhotoNote(null);
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setPhotoNote(
          permission.canAskAgain
            ? { text: 'Padayon needs the camera for this. Tap Camera to be asked again, or choose a photo instead.' }
            : { text: 'Camera access is off for Padayon. Turn it on in Settings, or choose a photo instead.', settings: true },
        );
        return;
      }
      const result = await ImagePicker.launchCameraAsync({ ...CROP, cameraType: ImagePicker.CameraType.front });
      if (!result.canceled) setPhoto(result.assets[0].uri);
    } catch {
      setPhotoNote({ text: 'The camera didn’t open. Try again, or choose a photo instead.' });
    }
  };

  const save = async () => {
    setSubmitted(true);
    if (!valid || !dirty || busy) return;
    if (namesChanged) {
      setBusy(true);
      setFailure(null);
      const error = await attempt(() => authClient.updateUser({ name, preferredName }));
      setBusy(false);
      if (error) {
        setFailure(authMessage(error));
        return;
      }
    }
    updateProfile({ photo });
    if (emailChanged) {
      // Two codes confirm the new address there, which then returns to Account.
      router.push({ pathname: '/change-email', params: { email } });
    } else {
      goBack('/account');
    }
  };

  // Native gets a "discard?" check. Web's Alert is a no-op, so there back just leaves.
  const back = () => {
    if (!dirty || Platform.OS === 'web') return goBack('/account');
    Alert.alert('Discard your changes?', 'Your profile stays as it was.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => goBack('/account') },
    ]);
  };

  const cta = busy ? 'Saving…' : !dirty ? 'No changes yet' : emailChanged ? 'Save and confirm email' : 'Save changes';

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <PageScreen
        header={<Header title="Edit profile" onBack={back} />}
        footer={<PrimaryButton label={cta} disabled={!dirty || busy} onPress={save} />}
        contentStyle={{ paddingHorizontal: 22, paddingTop: 8, gap: 24 }}>
        <View style={{ alignItems: 'center', gap: 14 }}>
          <Pressable onPress={choosePhoto} accessibilityRole="button" accessibilityLabel="Choose a profile photo">
            <Avatar name={values.name} photo={photo} size={104} raised />
            <View
              style={{
                position: 'absolute',
                right: -2,
                bottom: -2,
                width: 34,
                height: 34,
                borderRadius: 17,
                backgroundColor: p.ink,
                borderWidth: 3,
                borderColor: p.paper,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <Icon name="camera" size={15} color={p.onInk} />
            </View>
          </Pressable>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
            <PhotoAction icon="image" label="Library" a11y="Choose a photo from your library" onPress={choosePhoto} />
            <PhotoAction icon="camera" label="Camera" a11y="Take a photo" onPress={takePhoto} />
            {photo ? <PhotoAction icon="trash" label="Remove" a11y="Remove photo" onPress={() => setPhoto(null)} /> : null}
          </View>

          {photoNote ? (
            <View style={{ alignItems: 'center', gap: 6, paddingHorizontal: 10 }}>
              <Txt size={12.5} lh={18} color={p.flare} style={{ textAlign: 'center' }} accessibilityLiveRegion="polite">
                {photoNote.text}
              </Txt>
              {photoNote.settings ? (
                <Pressable onPress={() => Linking.openSettings()} hitSlop={8} accessibilityRole="link">
                  <Txt role="bodySemi" size={13} color={p.ink}>
                    Open Settings
                  </Txt>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>

        <View style={{ gap: 11 }}>
          <AuthField
            label="Full name"
            value={values.name}
            onChangeText={set('name')}
            onBlur={blur('name')}
            error={shown('name')}
            placeholder="Your full name"
            autoComplete="name"
            textContentType="name"
            autoCapitalize="words"
            returnKeyType="next"
            onSubmitEditing={() => preferredRef.current?.focus()}
            submitBehavior="submit"
          />

          <AuthField
            ref={preferredRef}
            label="What should we call you?"
            value={values.preferredName}
            onChangeText={set('preferredName')}
            onBlur={blur('preferredName')}
            error={shown('preferredName')}
            placeholder={name.split(/\s+/)[0] || 'First name'}
            autoComplete="given-name"
            textContentType="givenName"
            autoCapitalize="words"
            returnKeyType="next"
            onSubmitEditing={() => emailRef.current?.focus()}
            submitBehavior="submit"
          />
          {!shown('preferredName') ? (
            <Txt size={12.5} color={p.dim} style={{ paddingHorizontal: 6, marginTop: -4 }}>
              {`Home greets you with “Hello, ${preferredName || '…'}”.`}
            </Txt>
          ) : null}

          <AuthField
            ref={emailRef}
            label="Email"
            value={values.email}
            onChangeText={set('email')}
            onBlur={blur('email')}
            error={shown('email')}
            placeholder="name@school.edu"
            autoComplete="email"
            textContentType="emailAddress"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={save}
          />
          {emailChanged && !shown('email') ? (
            <Txt size={12.5} lh={18} color={p.dim} style={{ paddingHorizontal: 6, marginTop: -4 }}>
              {`We’ll send a code to ${profile.email} to confirm it’s you, then one to the new address. Until then you keep signing in with ${profile.email}.`}
            </Txt>
          ) : null}
        </View>

        {submitted && !valid ? (
          <Txt size={13} color={p.flare} accessibilityLiveRegion="polite" style={{ paddingHorizontal: 6 }}>
            Check the fields marked above.
          </Txt>
        ) : failure ? (
          <Txt size={13} lh={18} color={p.flare} accessibilityLiveRegion="polite" style={{ paddingHorizontal: 6 }}>
            {failure}
          </Txt>
        ) : null}
      </PageScreen>
    </KeyboardAvoidingView>
  );
}

/** A small outline pill under the avatar. */
function PhotoAction({
  icon,
  label,
  a11y,
  onPress,
}: {
  icon: IconName;
  label: string;
  a11y: string;
  onPress: () => void;
}) {
  const p = usePalette();

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        borderRadius: Radius.pill,
        borderWidth: 1,
        borderColor: p.line,
        backgroundColor: p.card,
        paddingVertical: 8,
        paddingHorizontal: 14,
        opacity: pressed ? 0.75 : 1,
      })}>
      <Icon name={icon} size={15} color={p.ink} />
      <Txt role="bodySemi" size={12.5}>
        {label}
      </Txt>
    </Pressable>
  );
}
