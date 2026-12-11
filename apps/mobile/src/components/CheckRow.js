import { Pressable, StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/useTheme.js';
import AppText from './AppText.js';

/** A tick box with its sentence. The whole row is the touch target (at least 48 dp high). */
export default function CheckRow({ label, checked, onChange, testID }) {
  const { colors, layout } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      onPress={() => onChange(!checked)}
      style={[styles.row, { minHeight: layout.controlHeight }]}>
      <View
        style={[
          styles.box,
          { borderColor: checked ? colors.primary : colors.controlBorder, backgroundColor: checked ? colors.primary : colors.surface, borderRadius: 4 },
        ]}>
        {checked ? <AppText style={{ color: colors.onPrimary, fontWeight: '800' }}>✓</AppText> : null}
      </View>
      <AppText style={styles.text}>{label}</AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  box: { width: 26, height: 26, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1 },
});
