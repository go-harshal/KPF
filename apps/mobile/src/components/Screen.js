import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StatusBar, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useHeaderShown } from '../navigation/ChromeContext.js';
import { useTabBarShown } from '../navigation/TabBarContext.js';
import { useTheme } from '../theme/useTheme.js';

/**
 * One screen: safe areas, a scrolling body that keeps the focused field visible, and the status-bar style for the theme.
 * `onRefresh` (an async function that reads the page again) turns on pull-down to refresh.
 */
export default function Screen({ children, footer, scroll = true, header, onRefresh }) {
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }, [onRefresh]);
  const { colors, dark, layout } = useTheme();
  const barShown = useTabBarShown(); // the bottom bar already clears the bottom of the screen
  const headerShown = useHeaderShown(); // and the persistent header the top
  const body = scroll ? (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingHorizontal: layout.mobileMargin }]}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={refresh} testID="screen-refresh" /> : undefined}
      automaticallyAdjustKeyboardInsets>
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.content, styles.fill, { paddingHorizontal: layout.mobileMargin }]}>{children}</View>
  );
  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: colors.canvas }]} edges={[...(headerShown ? [] : ['top']), 'left', 'right', ...(barShown ? [] : ['bottom'])]}>
      <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} backgroundColor={colors.canvas} />
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {header}
        {body}
        {footer ? <View style={[styles.footer, { paddingHorizontal: layout.mobileMargin, borderTopColor: colors.line }]}>{footer}</View> : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingTop: 16, paddingBottom: 24, flexGrow: 1 },
  footer: { paddingTop: 12, paddingBottom: 12, borderTopWidth: StyleSheet.hairlineWidth },
});
