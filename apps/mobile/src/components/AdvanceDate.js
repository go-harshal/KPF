import { View } from 'react-native';
import { advanceDays, dayText } from '../cart/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import AppText from './AppText.js';
import PickerField from './PickerField.js';

/**
 * The day the customer would like to collect (PRD 3.2, 12.5). Shown only while the farm allows asking in advance. It is a request: the
 * farm sets the collection date on the order.
 */
export default function AdvanceDate({ pickup, value, onChange }) {
  const { t, language } = usePreferences();
  if (!pickup?.advance) return null;
  const items = [
    { id: '', label: t('co_dateNone') },
    ...advanceDays(pickup, Date.now()).map(d => ({ id: d, label: dayText(d) })),
  ];
  const note = pickup.advance.note;
  return (
    <View>
      <PickerField
        testID="checkout-date"
        required={false}
        label={t('co_date')}
        items={items}
        value={value}
        onChange={onChange}
      />
      <AppText variant="small" tone="muted">
        {t('co_dateHint')}
      </AppText>
      {note ? <AppText variant="small">{note[language] || note.en}</AppText> : null}
    </View>
  );
}
