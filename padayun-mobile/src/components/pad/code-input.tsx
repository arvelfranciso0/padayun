import { useEffect, useImperativeHandle, useRef, useState, type ComponentRef, type Ref } from 'react';
import { Pressable, TextInput, View } from 'react-native';

import { Radius, Type } from '@/constants/theme';
import { usePalette } from '@/hooks/use-theme';

import { Txt } from './base';
import { useAutoFocus } from './use-auto-focus';

export const CODE_LENGTH = 6;

export type CodeInputHandle = ComponentRef<typeof TextInput>;

/**
 * Six boxes driven by one invisible input, so paste and iOS's one-time-code
 * autofill both land the whole code at once. Shared by email verification and
 * password reset.
 */
export function CodeInput({
  value,
  onChange,
  onSubmit,
  inputRef,
  label = 'Verification code',
}: {
  value: string;
  onChange: (code: string) => void;
  onSubmit?: () => void;
  inputRef?: Ref<CodeInputHandle>;
  label?: string;
}) {
  const p = usePalette();
  // Starts unfocused: the active box only shows once the input really has focus.
  const [focused, setFocused] = useState(false);
  const ownRef = useRef<CodeInputHandle>(null);
  useImperativeHandle(inputRef, () => ownRef.current as CodeInputHandle, []);
  const nativeAutoFocus = useAutoFocus(ownRef, true);
  const complete = value.length === CODE_LENGTH;

  return (
    <Pressable
      onPress={() => ownRef.current?.focus()}
      accessibilityRole="none"
      style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
      {Array.from({ length: CODE_LENGTH }).map((_, i) => {
        const digit = value[i];
        const active = focused && (i === value.length || (complete && i === CODE_LENGTH - 1));

        return (
          <View
            key={i}
            style={{
              flex: 1,
              maxWidth: 54,
              aspectRatio: 0.82,
              borderRadius: Radius.sm - 6,
              backgroundColor: p.card,
              borderWidth: 1.5,
              borderColor: active ? p.ink : p.line,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            {digit ? (
              <Txt role="display" size={24}>
                {digit}
              </Txt>
            ) : active ? (
              <View style={{ width: 2, height: 24, borderRadius: 1, backgroundColor: p.ink }} />
            ) : null}
          </View>
        );
      })}

      {/* The real input: invisible, but it owns the keyboard, paste and autofill. */}
      <TextInput
        ref={ownRef}
        value={value}
        onChangeText={(text) => onChange(text.replace(/\D/g, '').slice(0, CODE_LENGTH))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onSubmitEditing={onSubmit}
        autoFocus={nativeAutoFocus}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        maxLength={CODE_LENGTH}
        caretHidden
        accessibilityLabel={`${label}, ${CODE_LENGTH} digits`}
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          opacity: 0.01,
          color: 'transparent',
          fontFamily: Type.mono,
        }}
      />
    </Pressable>
  );
}

/** Seconds left before another code may be requested; `restart` resets it. */
export function useResendTimer(seconds = 30) {
  const [wait, setWait] = useState(seconds);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  return { wait, restart: () => setWait(seconds), label: `0:${String(Math.max(wait, 0)).padStart(2, '0')}` };
}
