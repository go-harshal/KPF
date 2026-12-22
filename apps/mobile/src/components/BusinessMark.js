import { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import { loadLogo } from '../data/contact.js';
import { useTheme } from '../theme/useTheme.js';
import AppText from './AppText.js';

/**
 * The mark beside the farm name: the logo set in the portal (PRD 17.2), or the letters KPF until there is one or when it cannot be
 * fetched. It is decoration: the name next to it is in words.
 */
export default function BusinessMark({ size = 44 }) {
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [logo, setLogo] = useState(null);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    let alive = true;
    loadLogo(api).then(id => {
      if (!alive) return;
      setBroken(false);
      setLogo(id);
    });
    return () => {
      alive = false;
    };
  }, [api]);

  const source = logo && !broken ? api.publicSource(`/brand/logo?v=${logo}`) : null;
  if (source)
    return (
      <Image
        testID="business-logo"
        source={source}
        resizeMode="contain"
        onError={() => setBroken(true)}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={{ width: size, height: size, borderRadius: layout.radius }}
      />
    );
  return (
    <View
      style={[styles.mark, { width: size, height: size, backgroundColor: colors.primary, borderRadius: layout.radius }]}
      importantForAccessibility="no-hide-descendants">
      <AppText style={{ color: colors.onPrimary, fontWeight: '800' }}>KPF</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { alignItems: 'center', justifyContent: 'center' },
});
