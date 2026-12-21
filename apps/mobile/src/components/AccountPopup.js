import { Modal, StyleSheet, View } from 'react-native';
import AppText from './AppText.js';
import Button from './Button.js';
import { useTheme } from '../theme/useTheme.js';

/**
 * A popup that tells the customer their account was suspended or deactivated (D-0208). It blocks the screen behind it until the
 * person presses the button (or the system back key), reads as an alert to a screen reader, and says the same in words, not only colour.
 */
export default function AccountPopup({ visible, heading, body, closeLabel, onClose, testID = 'account-popup' }) {
  const { colors } = useTheme();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} accessibilityViewIsModal>
      <View style={styles.backdrop}>
        <View
          style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.danger }]}
          accessibilityRole="alert"
          testID={testID}>
          <AppText variant="heading" style={styles.head} testID={`${testID}-heading`}>
            {heading}
          </AppText>
          <AppText style={styles.body} testID={`${testID}-body`}>
            {body}
          </AppText>
          <Button label={closeLabel} onPress={onClose} testID={`${testID}-close`} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 24 },
  card: { borderRadius: 16, borderWidth: 2, padding: 20, gap: 12 },
  head: { marginBottom: 4 },
  body: { marginBottom: 8 },
});
