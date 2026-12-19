import { StyleSheet, View } from 'react-native';
import AppText from './AppText.js';

/** A label with an amount on the right, read out as one sentence ("Total: ₹501.00"). */
export default function MoneyRow({ label, value, strong = false, testID }) {
  return (
    <View style={styles.row} accessible accessibilityLabel={`${label}: ${value}`} testID={testID}>
      <AppText style={strong ? styles.strong : undefined}>{label}</AppText>
      <AppText style={strong ? styles.strong : undefined}>{value}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 4 },
  strong: { fontWeight: '700' },
});
