/**
 * The iPad split route.
 *
 * Wide window -> the split (rail + session list on the left, chat on the right). Narrow window ->
 * straight back to the phone's roster, so rotating the iPad never leaves the split on a screen that
 * cannot hold it. The breakpoint lives in `src/split/layout.ts` (one literal, two readers).
 */
import { Redirect } from 'expo-router';
import React from 'react';
import { useWindowDimensions } from 'react-native';

import { SplitScreen } from '../src/split/SplitScreen';
import { isSplitWidth } from '../src/split/layout';

export default function SplitRoute() {
  const { width } = useWindowDimensions();
  if (!isSplitWidth(width)) return <Redirect href="/" />;
  return <SplitScreen />;
}
