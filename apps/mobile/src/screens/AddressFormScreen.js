import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import PickerField from '../components/PickerField.js';
import Screen from '../components/Screen.js';
import TextField from '../components/TextField.js';
import { addAddress, editAddress } from '../account/api.js';
import { accountFailure, addressBody, addressText, checkAddressForm } from '../account/rules.js';
import { formatMobileInput } from '../auth/rules.js';
import { clearBelow, LEVELS } from '../data/geo.js';
import { IDLE, useGeoLists } from '../data/useGeoLists.js';
import { usePreferences } from '../i18n/LanguageProvider.js';

const EMPTY = { stateId: null, districtId: null, talukaId: null, villageCityId: null, pinCodeId: null, addressLine1: '', addressLine2: '', landmark: '', businessName: '', contactPerson: '', contactMobile: '' };
const PLACE_LABELS = ['state', 'district', 'taluka', 'villageCity', 'pinCode'];

/**
 * M25, add or edit one address. Adding picks the place (the same five lists as sign-up, from the server) and the address lines; the
 * server refuses a place it does not serve. Editing changes the lines only: the place is fixed, because prices and the ledger follow
 * the PIN code (PRD 7.5), so a different place is a new address.
 */
export default function AddressFormScreen({ navigation, route }) {
  const { t, language } = usePreferences();
  const { api } = useAuth();
  const editing = route.params?.address ?? null;
  const [form, setForm] = useState(
    editing
      ? { ...EMPTY, addressLine1: editing.addressLine1 ?? '', addressLine2: editing.addressLine2 ?? '', landmark: editing.landmark ?? '', businessName: editing.businessName ?? '', contactPerson: editing.contactPerson ?? '' }
      : EMPTY,
  );
  const [errors, setErrors] = useState({});
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);
  const { lists, retry } = useGeoLists(api, form, language);

  const choose = key => id => {
    setForm(f => ({ ...clearBelow(f, key), [key]: id }));
    setErrors(e => ({ ...e, [key]: undefined }));
  };
  const text = key => value => {
    setForm(f => ({ ...f, [key]: key === 'contactMobile' ? formatMobileInput(value) : value }));
    if (errors[key]) setErrors(e => ({ ...e, [key]: undefined }));
  };

  const save = async () => {
    if (busy) return;
    const found = checkAddressForm(form, { withPlace: !editing });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setProblem(null);
    const body = addressBody(form, { withPlace: !editing });
    const res = editing ? await editAddress(api, editing.id, body) : await addAddress(api, body);
    setBusy(false);
    if (res.ok) navigation.goBack();
    else setProblem(accountFailure(res.status, res.code));
  };

  const field = (key, label, extra = {}) => (
    <TextField testID={`form-${key}`} label={label} value={form[key]} onChangeText={text(key)} error={errors[key]} {...extra} />
  );

  return (
    <Screen footer={<Button label={t('acc_save')} onPress={save} busy={busy} testID="form-save" />}>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="form-back" />
      <AppText variant="heading">{editing ? t('acc_editTitle') : t('acc_addTitle')}</AppText>
      {problem ? (
        <Notice kind="danger" testID="form-problem">
          {t(`acc_err_${problem}`)}
        </Notice>
      ) : null}
      {editing ? (
        <>
          <AppText testID="form-place">{addressText(editing).slice(-2).join(' · ')}</AppText>
          <AppText variant="small" tone="muted">
            {t('acc_placeFixed')}
          </AppText>
        </>
      ) : (
        LEVELS.map((level, i) => {
          const list = lists[level.key] ?? IDLE;
          const above = i > 0 ? LEVELS[i - 1].key : null;
          return (
            <PickerField
              key={level.key}
              testID={`form-${level.key}`}
              label={t(PLACE_LABELS[i])}
              items={list.items}
              value={form[level.key]}
              onChange={choose(level.key)}
              status={list.status}
              disabled={above ? !form[above] : false}
              error={errors[level.key]}
              onRetry={retry}
            />
          );
        })
      )}
      {field('addressLine1', t('addressLine1'), { hint: t('addressLine1Hint'), maxLength: 200 })}
      {field('addressLine2', t('addressLine2'), { optional: true, maxLength: 200 })}
      {field('landmark', t('landmark'), { optional: true, maxLength: 150 })}
      {field('businessName', t('businessName'), { optional: true, maxLength: 150 })}
      {field('contactPerson', t('acc_contactPerson'), { optional: true, maxLength: 100 })}
      {field('contactMobile', t('acc_contactMobile'), {
        optional: true,
        keyboardType: 'phone-pad',
        hint: editing?.contactMobileMasked ? t('acc_contactMobileKeep', { masked: editing.contactMobileMasked }) : t('acc_contactMobileHint'),
      })}
      <AppText variant="small" tone="muted" style={styles.note}>
        {t('pickupNote')}
      </AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({ note: { marginTop: 8 } });
