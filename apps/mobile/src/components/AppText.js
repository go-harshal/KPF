import { StyleSheet, Text } from 'react-native';
import { useFontFamily, useTheme } from '../theme/useTheme.js';

const SIZES = { title: 26, heading: 20, body: 16, small: 14, caption: 12 };

/** Text in the theme colour. Sizes scale with the device's text-size setting (allowFontScaling is left on). `tone`: ink, muted, danger. */
export default function AppText({ variant = 'body', tone = 'ink', style, children, ...rest }) {
  const { colors } = useTheme();
  const fontFamily = useFontFamily();
  const bold = variant === 'title' || variant === 'heading';
  return (
    <Text
      {...rest}
      accessibilityRole={rest.accessibilityRole ?? (bold ? 'header' : undefined)}
      style={[
        { fontFamily, color: colors[tone] ?? colors.ink, fontSize: SIZES[variant] ?? SIZES.body, lineHeight: Math.round((SIZES[variant] ?? 16) * 1.45) },
        bold && styles.bold,
        style,
      ]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({ bold: { fontWeight: '700' } });
