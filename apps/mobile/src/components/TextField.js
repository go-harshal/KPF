import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useFontFamily, useTheme } from '../theme/useTheme.js';
import AppText from './AppText.js';

/**
 * A labelled input. `error` is a reason code (shown in words under the field, and the border is thick as well as red, so the state
 * does not rely on colour). `prefix` is a fixed text before the input, such as +91. `secret` adds a show/hide control.
 */
export default function TextField({
  label,
  value,
  onChangeText,
  error,
  hint,
  optional = false,
  prefix,
  secret = false,
  testID,
  ...input
}) {
  const { colors, layout } = useTheme();
  const fontFamily = useFontFamily();
  const { t, reason } = usePreferences();
  const [shown, setShown] = useState(false);
  return (
    <View style={styles.wrap}>
      <AppText variant="small" style={styles.label}>
        {label}
        {optional ? ` · ${t('optional')}` : ' *'}
      </AppText>
      <View
        style={[
          styles.box,
          { minHeight: layout.controlHeight, borderRadius: layout.radius, backgroundColor: colors.surface, borderColor: error ? colors.danger : colors.controlBorder, borderWidth: error ? 2 : 1 },
        ]}>
        {prefix ? (
          <AppText tone="muted" style={styles.prefix} accessibilityElementsHidden importantForAccessibility="no">
            {prefix}
          </AppText>
        ) : null}
        <TextInput
          {...input}
          testID={testID}
          value={value}
          onChangeText={onChangeText}
          secureTextEntry={secret && !shown}
          accessibilityLabel={`${label}${optional ? '' : `, ${t('required')}`}`}
          accessibilityHint={error ? reason(error) : hint}
          placeholderTextColor={colors.muted}
          style={[styles.input, { color: colors.ink, fontFamily }]}
        />
        {secret ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={shown ? t('hidePassword') : t('showPassword')}
            onPress={() => setShown(s => !s)}
            hitSlop={8}
            style={styles.toggle}>
            <AppText variant="small" tone="muted" style={{ color: colors.primary }}>
              {shown ? t('hidePassword') : t('showPassword')}
            </AppText>
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <AppText variant="small" tone="danger" accessibilityLiveRegion="polite" style={styles.note}>
          {reason(error)}
        </AppText>
      ) : hint ? (
        <AppText variant="small" tone="muted" style={styles.note}>
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 16 },
  label: { fontWeight: '600', marginBottom: 6 },
  box: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12 },
  prefix: { marginRight: 8 },
  input: { flex: 1, fontSize: 16, paddingVertical: 10 },
  toggle: { minHeight: 44, justifyContent: 'center', paddingLeft: 8 },
  note: { marginTop: 4 },
});
