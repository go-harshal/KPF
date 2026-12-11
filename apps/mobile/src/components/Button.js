import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';
import { useTheme } from '../theme/useTheme.js';
import AppText from './AppText.js';

/** kind: primary (filled), secondary (outlined), text (no box). While `busy` it shows a spinner and ignores taps. */
export default function Button({ label, onPress, kind = 'primary', busy = false, disabled = false, accessibilityHint, testID }) {
  const { colors, layout } = useTheme();
  const off = disabled || busy;
  const fill = kind === 'primary' ? colors.primary : 'transparent';
  const ink = kind === 'primary' ? colors.onPrimary : colors.primary;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        { minHeight: layout.controlHeight, borderRadius: layout.radius, backgroundColor: fill, opacity: off ? 0.55 : pressed ? 0.85 : 1 },
        kind === 'secondary' && { borderWidth: 1.5, borderColor: colors.primary },
      ]}>
      {busy ? <ActivityIndicator color={ink} /> : null}
      <AppText style={{ color: ink, fontWeight: '600' }}>{label}</AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 10 },
});
