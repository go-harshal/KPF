import { StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/useTheme.js';
import AppText from './AppText.js';

const KINDS = {
  info: { fg: 'info', bg: 'infoBg', mark: 'i' },
  success: { fg: 'success', bg: 'successBg', mark: '✓' },
  warning: { fg: 'warning', bg: 'warningBg', mark: '!' },
  danger: { fg: 'danger', bg: 'dangerBg', mark: '!' },
};

/** A message box. It carries a mark (i, ✓, !) as well as a colour, and is announced by screen readers when it appears. */
export default function Notice({ kind = 'info', title, children, testID }) {
  const { colors, layout } = useTheme();
  const k = KINDS[kind] ?? KINDS.info;
  return (
    <View
      testID={testID}
      accessible
      accessibilityLiveRegion={kind === 'danger' || kind === 'warning' ? 'assertive' : 'polite'}
      style={[styles.box, { backgroundColor: colors[k.bg], borderRadius: layout.radius, borderColor: colors[k.fg] }]}>
      <AppText style={[styles.mark, { color: colors[k.fg] }]} importantForAccessibility="no">
        {k.mark}
      </AppText>
      <View style={styles.text}>
        {title ? <AppText style={styles.title}>{title}</AppText> : null}
        {typeof children === 'string' ? <AppText variant="small">{children}</AppText> : children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', gap: 12, padding: 12, borderWidth: 1, marginBottom: 16 },
  mark: { fontWeight: '700', width: 18, textAlign: 'center' },
  text: { flex: 1 },
  title: { fontWeight: '700', marginBottom: 2 },
});
