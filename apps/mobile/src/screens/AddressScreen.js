import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import PickerField from '../components/PickerField.js';
import Screen from '../components/Screen.js';
import TextField from '../components/TextField.js';
import { useRegistration } from '../auth/RegistrationContext.js';
import { checkAddress } from '../auth/rules.js';
import { clearBelow, LEVELS, loadLevel } from '../data/geo.js';
import { usePreferences } from '../i18n/LanguageProvider.js';

const IDLE = { status: 'idle', items: [] };

/** The lists of the five levels. A level loads when the one above it has a value; changing a level empties the ones below. */
function useGeoLists(api, address, language) {
  const [lists, setLists] = useState({});
  const [tick, setTick] = useState(0);
  const retry = () => setTick(n => n + 1);

  useEffect(() => {
    let alive = true;
    LEVELS.forEach(level => {
      const parentId = level.parent ? address[level.parent] : null;
      if (level.parent && !parentId) {
        setLists(l => (l[level.key]?.status === 'idle' ? l : { ...l, [level.key]: IDLE }));
        return;
      }
      setLists(l => ({ ...l, [level.key]: { status: 'loading', items: l[level.key]?.items ?? [] } }));
      loadLevel(api, level, parentId, language).then(res => {
        if (!alive) return;
        setLists(l => ({
          ...l,
          [level.key]: res.ok ? { status: 'ready', items: res.items } : { status: 'failed', items: [], code: res.code },
        }));
      });
    });
    return () => {
      alive = false;
    };
    // The five ids decide what to load; the language only changes the names.
  }, [api, language, tick, address.stateId, address.districtId, address.talukaId, address.villageCityId]); // eslint-disable-line react-hooks/exhaustive-deps

  return { lists, retry };
}

/** M04, step 2 of 3. The service area (five pickers from the server) and the address lines. */
export default function AddressScreen({ navigation }) {
  const { t } = usePreferences();
  const { language } = usePreferences();
  const { api } = useAuth();
  const { address, setAddress } = useRegistration();
  const { lists, retry } = useGeoLists(api, address, language);
  const [errors, setErrors] = useState({});

  const choose = key => id => {
    setAddress(a => ({ ...clearBelow(a, key), [key]: id }));
    setErrors(e => ({ ...e, [key]: undefined }));
  };
  const text = key => value => {
    setAddress(a => ({ ...a, [key]: value }));
    if (errors[key]) setErrors(e => ({ ...e, [key]: undefined }));
  };
  const states = lists.stateId;
  const emptyMaster = states?.status === 'ready' && states.items.length === 0;

  const next = () => {
    const found = checkAddress(address);
    setErrors(found);
    if (Object.keys(found).length === 0) navigation.navigate('Consent');
  };

  return (
    <Screen footer={<Button label={t('continue')} onPress={next} disabled={emptyMaster} testID="address-continue" />}>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} />
      <AppText variant="heading">{t('addressTitle')}</AppText>
      <AppText variant="small" tone="muted" style={styles.sub}>
        {t('addressSubtitle')} · {t('stepOf', { n: 2, total: 3 })}
      </AppText>
      {emptyMaster ? (
        <Notice kind="warning" title={t('pickerEmptyTitle')} testID="address-empty">
          {t('pickerEmptyBody')}
        </Notice>
      ) : null}
      {LEVELS.map((level, i) => {
        const list = lists[level.key] ?? IDLE;
        const above = i > 0 ? LEVELS[i - 1].key : null;
        return (
          <PickerField
            key={level.key}
            testID={`address-${level.key}`}
            label={t(['state', 'district', 'taluka', 'villageCity', 'pinCode'][i])}
            items={list.items}
            value={address[level.key]}
            onChange={choose(level.key)}
            status={list.status}
            disabled={above ? !address[above] : false}
            error={errors[level.key]}
            onRetry={retry}
          />
        );
      })}
      <TextField label={t('addressLine1')} hint={t('addressLine1Hint')} value={address.addressLine1} onChangeText={text('addressLine1')} error={errors.addressLine1} autoComplete="street-address" textContentType="fullStreetAddress" maxLength={200} testID="address-line1" />
      <TextField label={t('addressLine2')} optional value={address.addressLine2} onChangeText={text('addressLine2')} error={errors.addressLine2} maxLength={200} />
      <TextField label={t('landmark')} optional value={address.landmark} onChangeText={text('landmark')} error={errors.landmark} maxLength={150} />
      <AppText variant="small" tone="muted">
        {t('pickupNote')}
      </AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({ sub: { marginBottom: 16 } });
