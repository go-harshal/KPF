// Accessibility checks on the rendered screens (PRD 23.1; D-0274): what a screen reader or a finger would trip on. The test helpers run it
// after every step, so each screen the tests open is checked. It reads the props React Native hands to the phone; it cannot judge
// wording, reading order or real sizes on a device.
import { StyleSheet } from 'react-native';
import { layout } from '../src/theme/tokens.js';

const textIn = node => (typeof node === 'string' ? node : (node?.children ?? []).map(textIn).join(''));
const hidden = p =>
  p.accessibilityElementsHidden === true || p.importantForAccessibility === 'no' || p.importantForAccessibility === 'no-hide-descendants';
const named = p => typeof p.accessibilityLabel === 'string' && p.accessibilityLabel.trim().length > 0;

// Big enough to tap: a set height, or padding plus a line of text, or a wider touch area (hitSlop).
function tallEnough(node) {
  const s = StyleSheet.flatten(node.props.style) ?? {};
  const min = layout.minTouchTarget;
  if ((s.minHeight ?? 0) >= min || (s.height ?? 0) >= min) return true;
  const slop = typeof node.props.hitSlop === 'number' ? node.props.hitSlop * 2 : (node.props.hitSlop?.top ?? 0) + (node.props.hitSlop?.bottom ?? 0);
  const pad = (s.paddingTop ?? s.paddingVertical ?? s.padding ?? 0) + (s.paddingBottom ?? s.paddingVertical ?? s.padding ?? 0);
  const inner = contentHeight(node);
  return inner + pad + slop >= min;
}
// A rough floor for what is inside: each line of text counts 20 points, a fixed height counts itself, side-by-side content counts once.
function contentHeight(node) {
  if (typeof node === 'string') return 0;
  const s = StyleSheet.flatten(node.props?.style) ?? {};
  if (typeof s.height === 'number') return s.height;
  if (node.type === 'Text') return s.lineHeight ?? 20;
  const parts = (node.children ?? []).map(contentHeight);
  const own = s.flexDirection === 'row' ? Math.max(0, ...parts) : parts.reduce((a, b) => a + b, 0);
  return Math.max(own, s.minHeight ?? 0);
}

export function a11yProblems(tree) {
  const problems = [];
  const describe = node => `${node.type} ${JSON.stringify(node.props.testID ?? node.props.accessibilityLabel ?? textIn(node).slice(0, 40))}`;
  const walk = node => {
    if (node === null || node === undefined || typeof node === 'string') return;
    if (Array.isArray(node)) return node.forEach(walk);
    const p = node.props ?? {};
    if (hidden(p)) return;
    const pressable = node.type === 'View' && typeof p.onClick === 'function' && p.accessible !== false;
    if (pressable) {
      if (!named(p) && !textIn(node).trim()) problems.push(`no name: ${describe(node)}`);
      if (!p.accessibilityRole && !p.role) problems.push(`no role: ${describe(node)}`);
      if (!tallEnough(node)) problems.push(`under ${layout.minTouchTarget} points tall: ${describe(node)}`);
    }
    if (node.type === 'Text' && typeof p.onPress === 'function' && !p.accessibilityRole) problems.push(`no role: ${describe(node)}`);
    if (node.type === 'TextInput' && !named(p)) problems.push(`field with no name: ${describe(node)}`);
    if (node.type === 'RCTSwitch' && !named(p)) problems.push(`switch with no name: ${describe(node)}`);
    if (node.type === 'Image') {
      if (named(p) && p.accessible !== true) problems.push(`picture has a name a screen reader cannot reach: ${describe(node)}`);
      if (!named(p) && p.accessible !== false) problems.push(`picture neither described nor hidden: ${describe(node)}`);
    }
    walk(node.children);
  };
  walk(tree);
  return problems;
}
