import { StatusBar, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

// Development scaffold only. No business screen (M01 to M25), API client or secure storage exists yet.
function Content() {
  const insets = useSafeAreaInsets();
  const dark = useColorScheme() === 'dark';
  const colors = dark ? { bg: '#17150f', fg: '#f1eee6', muted: '#b7b0a0' } : { bg: '#fbfaf7', fg: '#1d1b16', muted: '#5c574c' };
  return (
    <View style={[styles.container, { backgroundColor: colors.bg, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.fg }]}>
        KPF
      </Text>
      <Text style={{ color: colors.muted }}>Customer app development scaffold. Nothing is functional yet.</Text>
    </View>
  );
}

export default function App() {
  const dark = useColorScheme() === 'dark';
  return (
    <SafeAreaProvider>
      <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
      <Content />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 20 },
  title: { fontSize: 28, fontWeight: '700', marginBottom: 8 },
});
