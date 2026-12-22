import { useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import { newKey } from '../api/client.js';
import AppText from '../components/AppText.js';
import AttachmentPicker from '../components/AttachmentPicker.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import ChoiceGroup from '../components/ChoiceGroup.js';
import Notice from '../components/Notice.js';
import PickerField from '../components/PickerField.js';
import Screen from '../components/Screen.js';
import TextField from '../components/TextField.js';
import { loadCategories } from '../data/contact.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { CATEGORIES, checkRequest, requestBody, supportFailure } from '../support/rules.js';
import { createGrievance, createTicket, loadOrderChoices } from '../support/api.js';

/**
 * M24 form. A customer picks "Ask for help" (a ticket) or "Formal complaint" (a statutory grievance), a kind of issue, optionally one of
 * their own orders, a subject and a description. There is no attachment: the server does not accept attachments yet. The request is sent
 * with one Idempotency-Key kept until the text or choices change, so a repeated tap or a retry after a lost answer cannot file it twice.
 */
export default function SupportFormScreen({ navigation, route }) {
  // Opened from an order page: that order is already chosen and stays in the list even when it is older than the page of orders loaded.
  const from = typeof route?.params?.orderId === 'string' && route.params.orderId ? { id: route.params.orderId, label: String(route.params.orderNumber ?? route.params.orderId) } : null;
  const { t, language } = usePreferences();
  const { api } = useAuth();
  const [kind, setKind] = useState('ticket');
  const [category, setCategory] = useState('Order issue');
  const [kinds, setKinds] = useState(null); // the farm's own categories, when it has saved some
  const [orderId, setOrderId] = useState(from?.id ?? '');
  const [orders, setOrders] = useState({ status: 'loading', items: [] });
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState([]); // photos already sent to the server, for a help request
  const [sending, setSending] = useState(false);
  const attempt = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await loadOrderChoices(api);
      if (!live) return;
      if (!res.ok) return setOrders(from ? { status: 'ready', items: [from] } : { status: 'failed', items: [] });
      const p = res.page ?? res.data;
      const loaded = (p.items ?? []).map(o => ({ id: o.id, label: o.orderNumber }));
      setOrders({ status: 'ready', items: from && !loaded.some(o => o.id === from.id) ? [from, ...loaded] : loaded });
    })();
    return () => {
      live = false;
    };
  }, [api]); // eslint-disable-line react-hooks/exhaustive-deps -- `from` comes from the route and does not change while the page is open

  useEffect(() => {
    let live = true;
    loadCategories(api).then(list => {
      if (!live || !list) return;
      setKinds(list);
      setCategory(now => (list.some(c => c.en === now) ? now : list[0].en));
    });
    return () => {
      live = false;
    };
  }, [api]);
  const categoryOptions = kinds
    ? kinds.map(c => ({ value: c.en, label: (language === 'hi' && c.hi) || c.en }))
    : CATEGORIES.map(c => ({ value: c.value, label: t(`sup_cat_${c.key}`) }));

  const edit = setter => v => {
    setter(v);
    attempt.current = null;
    setFailure(null);
  };

  const submit = async () => {
    const found = checkRequest({ title, description });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setFailure(null);
    // A formal complaint takes no files (the server refuses them).
    const attachmentAssetIds = kind === 'ticket' ? files.map(f => f.id) : [];
    const body = requestBody({ title, description, category, orderId, attachmentAssetIds });
    const a = attempt.current ?? { kind, key: newKey() };
    attempt.current = a;
    const res = await (kind === 'ticket' ? createTicket(api, body, a.key) : createGrievance(api, body, a.key));
    setBusy(false);
    if (!res.ok) return setFailure(supportFailure(res.status, res.code, res.errors));
    attempt.current = null;
    navigation.replace(kind === 'ticket' ? 'Ticket' : 'Grievance', { id: res.data.id, justFiled: true });
  };

  return (
    <Screen>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="supportform-back" />
      <AppText variant="heading">{t('sup_formTitle')}</AppText>
      <ChoiceGroup
        label={t('sup_kind')}
        options={[
          { value: 'ticket', label: t('sup_kindTicket') },
          { value: 'grievance', label: t('sup_kindGrievance') },
        ]}
        value={kind}
        onChange={edit(setKind)}
      />
      {kind === 'grievance' ? (
        <Notice kind="info" testID="supportform-grievance-note">
          {t('sup_grievanceNote')}
        </Notice>
      ) : null}
      <ChoiceGroup label={t('sup_category')} options={categoryOptions} value={category} onChange={edit(setCategory)} />
      <PickerField
        label={t('sup_order')}
        testID="supportform-order"
        items={[{ id: '', label: t('sup_noOrder') }, ...orders.items]}
        value={orderId}
        onChange={edit(setOrderId)}
        status={orders.status}
        onRetry={() => setOrders({ status: 'loading', items: [] })}
      />
      <TextField testID="supportform-title" label={t('sup_subject')} value={title} onChangeText={edit(setTitle)} maxLength={160} error={errors.title} />
      <TextField
        testID="supportform-description"
        label={t('sup_description')}
        value={description}
        onChangeText={edit(setDescription)}
        multiline
        maxLength={5000}
        error={errors.description}
      />
      {kind === 'ticket' ? (
        <AttachmentPicker files={files} onChange={edit(setFiles)} onBusy={setSending} testID="supportform-attach" />
      ) : (
        <AppText variant="small" tone="muted" style={styles.note}>
          {t('sup_noAttachment')}
        </AppText>
      )}
      {failure ? (
        <Notice kind="danger" testID="supportform-failed">
          {t(failure)}
        </Notice>
      ) : null}
      <Button label={t('sup_submit')} onPress={submit} busy={busy} disabled={sending} testID="supportform-submit" />
    </Screen>
  );
}

const styles = StyleSheet.create({ note: { marginTop: 4 } });
