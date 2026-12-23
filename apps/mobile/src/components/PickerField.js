import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useFontFamily, useTheme } from '../theme/useTheme.js';
import AppText from './AppText.js';
import Button from './Button.js';

/**
 * A select box that opens a full-screen list with a search box. `items` is [{ id, label }]. `status` is 'idle' | 'loading' | 'ready' |
 * 'failed'. `disabled` (a previous choice is missing) shows the disabled note. An empty ready list says so, in words, instead of
 * showing a blank list.
 */
export default function PickerField({ label, items, value, onChange, status = 'ready', disabled = false, error, onRetry, testID, required = true }) {
  const { colors, layout } = useTheme();
  const fontFamily = useFontFamily();
  const { t, reason } = usePreferences();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const chosen = items.find(i => i.id === value);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.filter(i => i.label.toLowerCase().includes(q)) : items;
  }, [items, query]);
  const off = disabled || status === 'loading';

  return (
    <View style={styles.wrap}>
      <AppText variant="small" style={styles.label}>
        {label}
        {required ? ' *' : ''}
      </AppText>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${chosen ? chosen.label : t('selectPlaceholder')}`}
        accessibilityHint={disabled ? t('selectFirst') : undefined}
        accessibilityState={{ disabled: off, busy: status === 'loading' }}
        disabled={off}
        onPress={() => {
          setQuery('');
          setOpen(true);
        }}
        style={[
          styles.box,
          {
            minHeight: layout.controlHeight,
            borderRadius: layout.radius,
            borderColor: error ? colors.danger : colors.controlBorder,
            borderWidth: error ? 2 : 1,
            backgroundColor: colors.surface,
            opacity: off ? 0.6 : 1,
          },
        ]}>
        <AppText tone={chosen ? 'ink' : 'muted'} style={styles.value}>
          {chosen ? chosen.label : t('selectPlaceholder')}
        </AppText>
        {status === 'loading' ? <ActivityIndicator color={colors.muted} /> : <AppText tone="muted">▾</AppText>}
      </Pressable>
      {disabled && !chosen ? (
        <AppText variant="small" tone="muted" style={styles.note}>
          {t('selectFirst')}
        </AppText>
      ) : null}
      {status === 'failed' ? (
        <View style={styles.note}>
          <AppText variant="small" tone="danger">
            {t('pickerLoadFailed')}
          </AppText>
          {onRetry ? <Button kind="text" label={t('retry')} onPress={onRetry} /> : null}
        </View>
      ) : null}
      {error ? (
        <AppText variant="small" tone="danger" accessibilityLiveRegion="polite" style={styles.note}>
          {reason(error)}
        </AppText>
      ) : null}

      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <SafeAreaView style={[styles.modal, { backgroundColor: colors.canvas }]}>
          <View style={[styles.modalHead, { paddingHorizontal: layout.mobileMargin }]}>
            <AppText variant="heading" style={styles.value}>
              {label}
            </AppText>
            <Button kind="text" label={t('pickerClose')} onPress={() => setOpen(false)} />
          </View>
          {items.length > 8 ? (
            <View style={{ paddingHorizontal: layout.mobileMargin }}>
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder={t('pickerSearch')}
                accessibilityLabel={t('pickerSearch')}
                placeholderTextColor={colors.muted}
                style={[styles.search, { fontFamily, color: colors.ink, borderColor: colors.controlBorder, backgroundColor: colors.surface, borderRadius: layout.radius }]}
              />
            </View>
          ) : null}
          <FlatList
            data={shown}
            keyExtractor={i => i.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: layout.mobileMargin, paddingBottom: 24 }}
            ListEmptyComponent={
              <AppText tone="muted" style={{ paddingVertical: 24 }}>
                {t('pickerEmptyBody')}
              </AppText>
            }
            renderItem={({ item }) => {
              const on = item.id === value;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('pickerChoose', { name: item.label })}
                  accessibilityState={{ selected: on }}
                  onPress={() => {
                    setOpen(false);
                    onChange(item.id);
                  }}
                  style={[styles.row, { minHeight: layout.controlHeight, borderBottomColor: colors.line }]}>
                  <AppText style={{ fontWeight: on ? '700' : '400' }}>
                    {on ? '✓ ' : ''}
                    {item.label}
                  </AppText>
                </Pressable>
              );
            }}
          />
        </SafeAreaView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 16 },
  label: { fontWeight: '600', marginBottom: 6 },
  box: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, gap: 8 },
  value: { flex: 1 },
  note: { marginTop: 4 },
  modal: { flex: 1 },
  modalHead: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  search: { borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, marginBottom: 8 },
  row: { justifyContent: 'center', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
});
