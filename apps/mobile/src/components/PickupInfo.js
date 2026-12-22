import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import { loadPickup } from '../data/contact.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';
import AppText from './AppText.js';

// "2027-01-26" as 26-01-2027, the day-first order used in India.
const dayText = day => day.split('-').reverse().join('-');

/** Where and when an order is collected (PRD 12.5). Nothing is shown when the server could not be asked. */
export default function PickupInfo() {
  const { t, language } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [pickup, setPickup] = useState(null);

  useEffect(() => {
    let alive = true;
    loadPickup(api).then(p => alive && setPickup(p));
    return () => {
      alive = false;
    };
  }, [api]);

  if (!pickup) return null;
  return (
    <View
      testID="pickup-info"
      style={[
        styles.box,
        { borderColor: colors.line, borderRadius: layout.radius },
      ]}>
      <AppText variant="small" style={styles.title}>
        {t('pk_title')}
      </AppText>
      {pickup.place ? (
        <>
          <AppText>{pickup.place.name}</AppText>
          <AppText selectable>{pickup.place.address}</AppText>
        </>
      ) : (
        <AppText>{t('pk_farm')}</AppText>
      )}
      <AppText variant="small" tone="muted">
        {t('pk_hours', pickup.hours)}
      </AppText>
      {pickup.sameDayCutoff ? (
        <AppText variant="small">
          {t('pk_cutoff', { time: pickup.sameDayCutoff })}
        </AppText>
      ) : null}
      {pickup.closedOn?.length ? (
        <AppText variant="small" style={styles.title}>
          {t('pk_closed', { days: pickup.closedOn.map(dayText).join(', ') })}
        </AppText>
      ) : null}
      {pickup.notice ? (
        <AppText variant="small">
          {pickup.notice[language] || pickup.notice.en}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, padding: 12, marginVertical: 8, gap: 2 },
  title: { fontWeight: '700' },
});
