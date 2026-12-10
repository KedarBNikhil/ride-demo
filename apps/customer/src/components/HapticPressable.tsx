import React from 'react';
import { Pressable, type PressableProps } from 'react-native';
import { selectionHaptic } from '../utils/haptics';

/** Feedback for successful, enabled button presses throughout the customer app. */
export function HapticPressable({ onPress, disabled, ...props }: PressableProps) {
  return <Pressable {...props} disabled={disabled} onPress={onPress ? (event) => {
    if (disabled) return;
    selectionHaptic();
    onPress(event);
  } : undefined} />;
}
