import React from 'react';
import { TextInput as RNTextInput } from 'react-native';

export const DEFAULT_PLACEHOLDER_COLOR = '#64748B';

/**
 * Shared TextInput wrapper that enforces legible placeholder, text, and cursor
 * contrast on light input surfaces even when the host device uses Dark Theme.
 */
const StyledTextInput = React.forwardRef(function StyledTextInput(
  { placeholderTextColor, selectionColor, cursorColor, style, ...props },
  ref
) {
  const resolvedPlaceholder =
    !placeholderTextColor || String(placeholderTextColor).toUpperCase() === '#94A3B8'
      ? DEFAULT_PLACEHOLDER_COLOR
      : placeholderTextColor;

  return (
    <RNTextInput
      ref={ref}
      placeholderTextColor={resolvedPlaceholder}
      selectionColor={selectionColor || '#4338CA'}
      cursorColor={cursorColor || '#4338CA'}
      style={[{ color: '#0F172A' }, style]}
      {...props}
    />
  );
});

export default StyledTextInput;
