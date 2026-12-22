import AppText from './AppText.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';

/** PRD 9.3: whether there is saleable stock, in words (never by colour alone) and never as a number. Nothing if the server said nothing. */
export default function StockLabel({ availability, testID }) {
  const { t } = usePreferences();
  const { colors } = useTheme();
  if (availability !== 'AVAILABLE' && availability !== 'UNAVAILABLE') return null;
  const yes = availability === 'AVAILABLE';
  return (
    <AppText testID={testID} variant="small" style={{ fontWeight: '600', color: yes ? colors.primary : colors.muted }}>
      {yes ? '✓ ' : '✕ '}
      {t(`cat_stock_${availability}`)}
    </AppText>
  );
}
