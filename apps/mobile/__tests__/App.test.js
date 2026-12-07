import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

test('renders the scaffold screen with a header and the not-functional notice', async () => {
  let renderer;
  await ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(<App />);
  });
  const text = JSON.stringify(renderer.toJSON());
  expect(text).toContain('KPF');
  expect(text).toContain('Nothing is functional yet');
  expect(text).toContain('"accessibilityRole":"header"');
});
