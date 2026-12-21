import { Pressable, StyleSheet, View } from 'react-native';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';
import AppText from './AppText.js';

/** One choice out of a few, all visible (radio buttons). `options` is [{ value, label }]. The chosen one is filled and ticked. */
export default function ChoiceGroup({ label, options, value, onChange, error, hint, required = true, testID }) {
  const { colors, layout } = useTheme();
  const { reason } = usePreferences();
  return (
    <View style={styles.wrap} accessibilityRole="radiogroup" accessibilityLabel={label} testID={testID}>
      <AppText variant="small" style={styles.label}>
        {label}
        {required ? ' *' : ''}
      </AppText>
      <View style={styles.options}>
        {options.map(o => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              testID={testID ? `${testID}-${o.value || 'all'}` : undefined}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={o.label}
              onPress={() => onChange(o.value)}
              style={[
                styles.option,
                {
                  minHeight: layout.controlHeight,
                  borderRadius: layout.radius,
                  borderColor: on ? colors.primary : colors.controlBorder,
                  borderWidth: on ? 2 : 1,
                  backgroundColor: on ? colors.primary2 : colors.surface,
                },
              ]}>
              <AppText style={{ fontWeight: on ? '700' : '400' }}>
                {on ? '✓ ' : ''}
                {o.label}
              </AppText>
            </Pressable>
          );
        })}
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
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  option: { paddingHorizontal: 14, paddingVertical: 8, justifyContent: 'center' },
  note: { marginTop: 4 },
});
