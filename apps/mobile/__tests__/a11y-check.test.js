// The accessibility check itself: it must find each kind of fault (otherwise a green run would mean nothing).
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Image, Pressable, Switch, Text, TextInput, View } from 'react-native';
import { a11yProblems } from '../test-utils/a11y.js';

const problemsOf = async element => {
  let renderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<View>{element}</View>);
  });
  return a11yProblems(renderer.toJSON()).map(p => p.split(':')[0]);
};
const noop = () => {};

test('faults are found', async () => {
  expect(await problemsOf(<Pressable onPress={noop} />)).toEqual(['no name', 'no role', 'under 44 points tall']);
  expect(await problemsOf(<Text onPress={noop}>more</Text>)).toEqual(['no role']);
  expect(await problemsOf(<TextInput />)).toEqual(['field with no name']);
  expect(await problemsOf(<Switch value={false} onValueChange={noop} />)).toEqual(['switch with no name']);
  expect(await problemsOf(<Image source={{ uri: 'x' }} />)).toEqual(['picture neither described nor hidden']);
  expect(await problemsOf(<Image source={{ uri: 'x' }} accessibilityLabel="egg" />)).toEqual(['picture has a name a screen reader cannot reach']);
});

test('good controls pass, and hidden parts are skipped', async () => {
  expect(
    await problemsOf(
      <>
        <Pressable accessibilityRole="button" onPress={noop} style={{ minHeight: 48 }}>
          <Text>Go</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Help" onPress={noop} hitSlop={12} style={{ height: 24 }} />
        <TextInput accessibilityLabel="Name" />
        <Image source={{ uri: 'x' }} accessible accessibilityLabel="egg" />
        <Image source={{ uri: 'x' }} accessible={false} />
        <View importantForAccessibility="no-hide-descendants">
          <TextInput />
        </View>
      </>,
    ),
  ).toEqual([]);
});
