import { useEffect, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TABS } from '../navigation/tabs.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';
import AppText from './AppText.js';

/**
 * The bottom navigation (Blueprint 7.2): Home, Catalogue, Orders, Offers, Account. Words only, no icons. The page you are on is shown by a
 * bar above its label AND a heavier label, never by colour alone, and is announced as selected. It steps aside while the keyboard is open.
 */
export default function TabBar({ current, onGo }) {
  const { t } = usePreferences();
  const { colors, layout } = useTheme();
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const on = Keyboard.addListener('keyboardDidShow', () => setTyping(true));
    const off = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => {
      on.remove();
      off.remove();
    };
  }, []);
  if (typing) return null;
  return (
    <SafeAreaView
      edges={['bottom', 'left', 'right']}
      style={{
        backgroundColor: colors.surface,
        borderTopColor: colors.line,
        borderTopWidth: StyleSheet.hairlineWidth,
      }}
    >
      <View accessibilityRole="tablist" testID="tab-bar" style={styles.row}>
        {TABS.map(tab => {
          const selected = tab.route === current;
          return (
            <Pressable
              key={tab.route}
              testID={`tab-${tab.route}`}
              accessibilityRole="tab"
              accessibilityLabel={t(tab.label)}
              accessibilityState={{ selected }}
              onPress={() => onGo(tab.route)}
              style={[
                styles.item,
                { minHeight: Math.max(layout.minTouchTarget, 56) },
              ]}
            >
              <View
                style={[
                  styles.marker,
                  {
                    backgroundColor: selected ? colors.primary : 'transparent',
                  },
                ]}
              />
              <AppText
                variant="small"
                style={{
                  color: selected ? colors.primary : colors.muted,
                  fontWeight: selected ? '700' : '400',
                }}
                numberOfLines={1}
              >
                {t(tab.label)}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
    gap: 6,
  },
  marker: { height: 3, width: 28, borderRadius: 2 },
});
