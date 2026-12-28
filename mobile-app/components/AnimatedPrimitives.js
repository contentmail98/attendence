import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  LayoutAnimation,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  UIManager,
  View,
} from 'react-native';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  try {
    UIManager.setLayoutAnimationEnabledExperimental(true);
  } catch (e) {}
}

export function getTransitionConfig(reduced) {
  if (reduced) {
    return {
      springSpeed: 99,
      springBounciness: 0,
      slideDuration: 0,
      fadeDuration: 90,
      useLateralSlide: false,
      allowOvershoot: false,
    };
  }
  return {
    springSpeed: 18,
    springBounciness: 5,
    slideDuration: 260,
    fadeDuration: 200,
    useLateralSlide: true,
    allowOvershoot: true,
  };
}

export function resolveSwipeDecision(dx, vx, width, currentIndex, count) {
  const safeWidth = Math.max(240, width || 360);
  const threshold = safeWidth * 0.22;
  const isFlickLeft = vx < -0.35 && dx < -18;
  const isFlickRight = vx > 0.35 && dx > 18;

  if ((dx < -threshold || isFlickLeft) && currentIndex < count - 1) {
    return { nextIndex: currentIndex + 1, direction: 1, committed: true };
  }
  if ((dx > threshold || isFlickRight) && currentIndex > 0) {
    return { nextIndex: currentIndex - 1, direction: -1, committed: true };
  }
  return { nextIndex: currentIndex, direction: 0, committed: false };
}

export function useReducedMotion() {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((val) => {
        if (mounted) setReduced(!!val);
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (val) => {
      if (mounted) setReduced(!!val);
    });
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);

  return reduced;
}

export function AnimatedEntrance({
  children,
  delay = 0,
  distance = 14,
  duration = 320,
  style,
}) {
  const reduced = useReducedMotion();
  const opacity = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const translateY = useRef(new Animated.Value(reduced ? 0 : distance)).current;

  useEffect(() => {
    if (reduced) {
      opacity.setValue(1);
      translateY.setValue(0);
      return;
    }
    opacity.setValue(0);
    translateY.setValue(distance);
    const anim = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration,
        delay,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: duration + 40,
        delay,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [delay, distance, duration, opacity, reduced, translateY]);

  return (
    <Animated.View style={[style, { opacity, transform: [{ translateY }] }]}>
      {children}
    </Animated.View>
  );
}

/**
 * Horizontal Swipe + Slide Container adapted from 21ar/open-ui Shots 1519153889
 * ("X Tabs Text Morph Swipe Interaction").
 * - Tracks live horizontal finger drag separately from committed selection.
 * - Slides cleanly on commit/tab switch; snaps back on short drag.
 * - Supports keyboard ArrowLeft/ArrowRight on web and respects reduced motion.
 */
export function SwipeablePager({
  tabs = [],
  activeTab,
  onTabChange,
  children,
  style,
  enabled = true,
}) {
  const reduced = useReducedMotion();
  const [viewportWidth, setViewportWidth] = useState(360);
  const dragX = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const prevIndexRef = useRef(Math.max(0, tabs.indexOf(activeTab)));
  const isDraggingRef = useRef(false);

  const currentIndex = tabs.indexOf(activeTab);

  // Slide-in settle whenever committed tab changes
  useEffect(() => {
    if (currentIndex < 0) {
      prevIndexRef.current = -1;
      return;
    }
    const prevIdx = prevIndexRef.current;
    prevIndexRef.current = currentIndex;

    if (reduced || prevIdx < 0 || prevIdx === currentIndex) {
      dragX.setValue(0);
      opacity.setValue(1);
      return;
    }

    const dir = currentIndex > prevIdx ? 1 : -1;
    const travel = Math.min(110, Math.round(viewportWidth * 0.28));
    dragX.setValue(dir * travel);
    opacity.setValue(0.35);

    Animated.parallel([
      Animated.spring(dragX, {
        toValue: 0,
        tension: 95,
        friction: 14,
        useNativeDriver: true,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: 210,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [activeTab, currentIndex, dragX, opacity, reduced, viewportWidth]);

  // Keyboard ArrowLeft / ArrowRight support on web (ignores when focus inside input/textarea)
  useEffect(() => {
    if (Platform.OS !== 'web' || !enabled || typeof window === 'undefined') return;
    const handleKey = (ev) => {
      if (currentIndex < 0) return;
      const tag = (ev.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || ev.target?.isContentEditable) return;
      if (ev.key === 'ArrowRight' && currentIndex < tabs.length - 1) {
        onTabChange && onTabChange(tabs[currentIndex + 1]);
      } else if (ev.key === 'ArrowLeft' && currentIndex > 0) {
        onTabChange && onTabChange(tabs[currentIndex - 1]);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [currentIndex, enabled, onTabChange, tabs]);

  const panResponder = useRef(null);
  panResponder.current = PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => {
      if (!enabled || reduced || currentIndex < 0) return false;
      const absDx = Math.abs(gesture.dx);
      const absDy = Math.abs(gesture.dy);
      return absDx > 14 && absDx > absDy * 1.45;
    },
    onPanResponderGrant: () => {
      isDraggingRef.current = true;
    },
    onPanResponderMove: (_, gesture) => {
      if (!isDraggingRef.current) return;
      const atStartEdge = currentIndex === 0 && gesture.dx > 0;
      const atEndEdge = currentIndex === tabs.length - 1 && gesture.dx < 0;
      const dampedDx = (atStartEdge || atEndEdge) ? gesture.dx * 0.22 : gesture.dx * 0.65;
      dragX.setValue(dampedDx);
    },
    onPanResponderRelease: (_, gesture) => {
      isDraggingRef.current = false;
      const decision = resolveSwipeDecision(gesture.dx, gesture.vx, viewportWidth, currentIndex, tabs.length);
      if (decision.committed && onTabChange) {
        const outTarget = -decision.direction * Math.min(80, viewportWidth * 0.2);
        Animated.timing(dragX, {
          toValue: outTarget,
          duration: 95,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }).start(() => {
          onTabChange(tabs[decision.nextIndex]);
        });
      } else {
        Animated.spring(dragX, {
          toValue: 0,
          tension: 120,
          friction: 15,
          useNativeDriver: true,
        }).start();
      }
    },
    onPanResponderTerminate: () => {
      isDraggingRef.current = false;
      Animated.spring(dragX, {
        toValue: 0,
        tension: 120,
        friction: 15,
        useNativeDriver: true,
      }).start();
    },
  });

  return (
    <Animated.View
      onLayout={(e) => {
        const w = e.nativeEvent?.layout?.width;
        if (w && Math.abs(w - viewportWidth) > 2) setViewportWidth(w);
      }}
      style={[style, { opacity, transform: [{ translateX: dragX }] }]}
      {...(currentIndex >= 0 ? panResponder.current.panHandlers : {})}
    >
      {children}
    </Animated.View>
  );
}

/**
 * Morphing Bottom Navigation Pill Bar adapted from 21ar/open-ui Shots 1519153889
 * ("X Tabs Text Morph Swipe Interaction").
 * - Inactive tabs render clean monochrome icons.
 * - Selected tab morphs into an expanded Indigo pill displaying icon + label.
 */
export function MorphingBottomBar({ items = [], activeKey, onSelect, style }) {
  const reduced = useReducedMotion();

  const handlePress = (key) => {
    if (!reduced) {
      LayoutAnimation.configureNext(
        LayoutAnimation.create(
          220,
          LayoutAnimation.Types.easeInEaseOut,
          LayoutAnimation.Properties.scaleX
        )
      );
    }
    onSelect && onSelect(key);
  };

  return (
    <View style={[styles.morphNavBar, style]} accessibilityRole="tablist">
      {items.map((item) => {
        const active = item.key === activeKey;
        return (
          <TouchableOpacity
            key={item.key}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: active }}
            onPress={() => handlePress(item.key)}
            activeOpacity={0.8}
            style={[
              styles.morphNavItem,
              active ? styles.morphNavItemActive : styles.morphNavItemInactive,
            ]}
          >
            {item.renderIcon(active ? '#FFFFFF' : '#64748B', active ? 18 : 20)}
            {active && (
              <Text style={styles.morphNavActiveLabel} numberOfLines={1}>
                {item.label}
              </Text>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

/**
 * Sliding Segmented Pill Control with spring indicator tracking.
 */
export function AnimatedSegmentedPill({
  options = [],
  value,
  onChange,
  style,
}) {
  const reduced = useReducedMotion();
  const [layouts, setLayouts] = useState({});
  const indicatorX = useRef(new Animated.Value(0)).current;
  const indicatorW = useRef(new Animated.Value(0)).current;
  const hasInitialized = useRef(false);

  useEffect(() => {
    const target = layouts[value];
    if (!target) return;
    if (reduced || !hasInitialized.current) {
      hasInitialized.current = true;
      indicatorX.setValue(target.x);
      indicatorW.setValue(target.width);
      return;
    }
    Animated.parallel([
      Animated.spring(indicatorX, {
        toValue: target.x,
        tension: 95,
        friction: 14,
        useNativeDriver: false,
      }),
      Animated.spring(indicatorW, {
        toValue: target.width,
        tension: 95,
        friction: 14,
        useNativeDriver: false,
      }),
    ]).start();
  }, [value, layouts, indicatorX, indicatorW, reduced]);

  return (
    <View style={[styles.segContainer, style]} accessibilityRole="tablist">
      {!!layouts[value] && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.segIndicator,
            {
              left: indicatorX,
              width: indicatorW,
            },
          ]}
        />
      )}
      {options.map((opt, idx) => {
        const optKey = String(opt?.key ?? opt?.value ?? idx);
        const active = optKey === String(value ?? '');
        return (
          <TouchableOpacity
            key={optKey}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onLayout={(e) => {
              const { x, width } = e.nativeEvent.layout;
              setLayouts((prev) => {
                const cur = prev[optKey];
                if (cur && Math.abs(cur.x - x) < 1 && Math.abs(cur.width - width) < 1) return prev;
                return { ...prev, [optKey]: { x, width } };
              });
            }}
            onPress={() => onChange && onChange(optKey)}
            activeOpacity={0.8}
            style={styles.segOption}
          >
            <Text style={[styles.segText, active && styles.segTextActive]} numberOfLines={1}>
              {opt.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export function AnimatedTabStage({ stageKey, children, style }) {
  const reduced = useReducedMotion();
  const opacity = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const translateX = useRef(new Animated.Value(reduced ? 0 : 18)).current;

  useEffect(() => {
    if (reduced) {
      opacity.setValue(1);
      translateX.setValue(0);
      return;
    }
    opacity.setValue(0);
    translateX.setValue(18);
    const anim = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 210,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(translateX, {
        toValue: 0,
        tension: 100,
        friction: 15,
        useNativeDriver: true,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [stageKey, opacity, reduced, translateX]);

  return (
    <Animated.View style={[style, { opacity, transform: [{ translateX }] }]}>
      {children}
    </Animated.View>
  );
}

export function AnimatedPressableCard({
  onPress,
  onLongPress,
  style,
  containerStyle,
  children,
  disabled = false,
  activeOpacity = 0.88,
  accessibilityLabel,
}) {
  const reduced = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;

  const handlePressIn = () => {
    if (reduced || disabled) return;
    Animated.spring(scale, {
      toValue: 0.965,
      useNativeDriver: true,
      speed: 32,
      bounciness: 4,
    }).start();
  };

  const handlePressOut = () => {
    if (reduced || disabled) return;
    Animated.spring(scale, {
      toValue: 1,
      useNativeDriver: true,
      speed: 22,
      bounciness: 8,
    }).start();
  };

  return (
    <Animated.View style={[containerStyle, { transform: [{ scale }] }]}>
      <TouchableOpacity
        style={style}
        onPress={onPress}
        onLongPress={onLongPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        disabled={disabled}
        activeOpacity={activeOpacity}
        accessibilityLabel={accessibilityLabel}
      >
        {children}
      </TouchableOpacity>
    </Animated.View>
  );
}

export function LivePulseBadge({ color = '#10B981', size = 8, style }) {
  const reduced = useReducedMotion();
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 1450,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, reduced]);

  const ringScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 2.3],
  });
  const ringOpacity = pulse.interpolate({
    inputRange: [0, 0.7, 1],
    outputRange: [0.65, 0.18, 0],
  });

  return (
    <View style={[styles.pulseWrap, { width: size * 2.2, height: size * 2.2 }, style]}>
      {!reduced && (
        <Animated.View
          style={{
            position: 'absolute',
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: color,
            opacity: ringOpacity,
            transform: [{ scale: ringScale }],
          }}
        />
      )}
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

export function AnimatedCounter({
  value = 0,
  prefix = '',
  suffix = '',
  style,
  duration = 520,
}) {
  const target = Number(value) || 0;
  const reduced = useReducedMotion();
  const animVal = useRef(new Animated.Value(target)).current;
  const [display, setDisplay] = useState(target);

  useEffect(() => {
    if (reduced) {
      setDisplay(target);
      return;
    }
    const id = animVal.addListener(({ value: v }) => {
      setDisplay(Math.round(v));
    });
    Animated.timing(animVal, {
      toValue: target,
      duration,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
    return () => {
      animVal.removeListener(id);
    };
  }, [target, animVal, duration, reduced]);

  return (
    <Text style={style}>
      {prefix}
      {Number(display).toLocaleString()}
      {suffix}
    </Text>
  );
}

export function AnimatedProgressBar({
  percent = 0,
  color = '#4F46E5',
  trackColor = '#E2E8F0',
  height = 7,
  style,
}) {
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  const reduced = useReducedMotion();
  const widthAnim = useRef(new Animated.Value(reduced ? clamped : 0)).current;

  useEffect(() => {
    if (reduced) {
      widthAnim.setValue(clamped);
      return;
    }
    Animated.timing(widthAnim, {
      toValue: clamped,
      duration: 540,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [clamped, reduced, widthAnim]);

  const widthInterpolated = widthAnim.interpolate({
    inputRange: [0, 100],
    outputRange: ['0%', '100%'],
  });

  return (
    <View
      style={[
        styles.progressTrack,
        { backgroundColor: trackColor, height, borderRadius: height },
        style,
      ]}
    >
      <Animated.View
        style={{
          height,
          borderRadius: height,
          backgroundColor: color,
          width: widthInterpolated,
        }}
      />
    </View>
  );
}

/**
 * Concentric Radar / Scanner Beacon for Login Hero Landing Screen.
 * Respects reduced motion automatically.
 */
export function BiometricRadarBeacon({ size = 84, color = 'rgba(255,255,255,0.45)', children }) {
  const reduced = useReducedMotion();
  const ring1 = useRef(new Animated.Value(0)).current;
  const ring2 = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduced) return;
    const makeWave = (anim, delay) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(anim, {
            toValue: 1,
            duration: 2200,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(anim, {
            toValue: 0,
            duration: 0,
            useNativeDriver: true,
          }),
        ])
      );
    const a1 = makeWave(ring1, 0);
    const a2 = makeWave(ring2, 950);
    a1.start();
    a2.start();
    return () => {
      a1.stop();
      a2.stop();
    };
  }, [ring1, ring2, reduced]);

  const makeRingStyle = (anim) => ({
    position: 'absolute',
    width: size,
    height: size,
    borderRadius: size / 2,
    borderWidth: 1.5,
    borderColor: color,
    opacity: anim.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.65, 0.2, 0] }),
    transform: [{ scale: anim.interpolate({ inputRange: [0, 1], outputRange: [1, 1.75] }) }],
  });

  return (
    <View style={{ width: size * 1.45, height: size * 1.45, alignItems: 'center', justifyContent: 'center' }}>
      {!reduced && <Animated.View style={makeRingStyle(ring1)} />}
      {!reduced && <Animated.View style={makeRingStyle(ring2)} />}
      {children}
    </View>
  );
}

/**
 * Live Gate Scanner Sweep + Real-Time Arrival Ticker for Home ("Landing") Screen.
 * Shows continuous optical gate sweep + sliding scan feed across Admin, Faculty, and Parent home views.
 */
export function LiveGateTelemetryStrip({
  label = 'BIOMETRIC GATE',
  statusText = 'Live Sync Active',
  detailText = 'Awaiting next fingerprint or card scan',
  accent = '#10B981',
  badgeText = 'ONLINE',
  onPress,
}) {
  const reduced = useReducedMotion();
  const [railWidth, setRailWidth] = useState(260);
  const sweepX = useRef(new Animated.Value(0)).current;
  const tickerSlide = useRef(new Animated.Value(0)).current;
  const tickerOpacity = useRef(new Animated.Value(1)).current;

  // Optical gate scanner beam sweep loop
  useEffect(() => {
    if (reduced) {
      sweepX.setValue(0);
      return;
    }
    sweepX.setValue(-90);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(sweepX, {
          toValue: Math.max(220, railWidth),
          duration: 2100,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.delay(450),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [railWidth, reduced, sweepX]);

  // Animate text swap whenever latest punch changes
  useEffect(() => {
    if (reduced) return;
    tickerSlide.setValue(10);
    tickerOpacity.setValue(0);
    Animated.parallel([
      Animated.timing(tickerOpacity, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(tickerSlide, {
        toValue: 0,
        tension: 110,
        friction: 14,
        useNativeDriver: true,
      }),
    ]).start();
  }, [statusText, detailText, reduced, tickerOpacity, tickerSlide]);

  const Wrapper = onPress ? TouchableOpacity : View;

  return (
    <Wrapper
      onPress={onPress}
      activeOpacity={0.85}
      style={styles.telemetryBox}
    >
      <View style={styles.telemetryTopRow}>
        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0 }}>
          <LivePulseBadge color={accent} size={7} style={{ marginRight: 6 }} />
          <Text style={styles.telemetryEyebrow} numberOfLines={1}>
            {label}
          </Text>
        </View>
        <View style={[styles.telemetryPill, { backgroundColor: accent + '18', borderColor: accent + '40' }]}>
          <Text style={[styles.telemetryPillTxt, { color: accent }]}>{badgeText}</Text>
        </View>
      </View>

      <Animated.View style={{ opacity: tickerOpacity, transform: [{ translateY: tickerSlide }] }}>
        <Text style={styles.telemetryMain} numberOfLines={1}>
          {statusText}
        </Text>
        <Text style={styles.telemetrySub} numberOfLines={1}>
          {detailText}
        </Text>
      </Animated.View>

      {/* Optical Scanner Beam Track */}
      <View
        style={styles.telemetryRail}
        onLayout={(e) => {
          const w = e.nativeEvent?.layout?.width;
          if (w && Math.abs(w - railWidth) > 4) setRailWidth(w);
        }}
      >
        <Animated.View
          style={[
            styles.telemetryBeam,
            {
              backgroundColor: accent,
              transform: [{ translateX: sweepX }],
            },
          ]}
        />
      </View>
    </Wrapper>
  );
}

/**
 * Shimmering skeleton card placeholders shown during initial data fetches so lists never flash blank.
 */
export function SkeletonCardList({ count = 3 }) {
  const reduced = useReducedMotion();
  const pulse = useRef(new Animated.Value(reduced ? 0.65 : 0.4)).current;

  useEffect(() => {
    if (reduced) {
      pulse.setValue(0.65);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.9, duration: 700, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.4, duration: 700, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [reduced, pulse]);

  return (
    <View style={{ gap: 10, paddingVertical: 6 }}>
      {Array.from({ length: count }).map((_, idx) => (
        <Animated.View key={idx} style={[styles.skeletonCard, { opacity: pulse }]}>
          <View style={styles.skeletonBarLg} />
          <View style={styles.skeletonBarMd} />
          <View style={styles.skeletonBarSm} />
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  pulseWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressTrack: {
    width: '100%',
    overflow: 'hidden',
  },
  morphNavBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 22 : 12,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 10,
  },
  morphNavItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 40,
    borderRadius: 20,
  },
  morphNavItemInactive: {
    paddingHorizontal: 12,
    backgroundColor: 'transparent',
  },
  morphNavItemActive: {
    paddingHorizontal: 14,
    backgroundColor: '#4F46E5',
    gap: 6,
  },
  morphNavActiveLabel: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  segContainer: {
    flexDirection: 'row',
    position: 'relative',
    backgroundColor: '#E2E8F0',
    borderRadius: 12,
    padding: 3,
    marginBottom: 12,
  },
  segIndicator: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    backgroundColor: '#FFFFFF',
    borderRadius: 9,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 2,
  },
  segOption: {
    flex: 1,
    paddingVertical: 7,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  segText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  segTextActive: {
    color: '#0F172A',
    fontWeight: '800',
  },
  telemetryBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 9,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginTop: 10,
    marginBottom: 4,
    overflow: 'hidden',
  },
  telemetryTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
    gap: 8,
  },
  telemetryEyebrow: {
    fontSize: 10,
    fontWeight: '900',
    color: '#475569',
    letterSpacing: 0.5,
  },
  telemetryPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
    borderWidth: 1,
  },
  telemetryPillTxt: {
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  telemetryMain: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  telemetrySub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
    marginBottom: 8,
  },
  telemetryRail: {
    height: 3,
    backgroundColor: '#E2E8F0',
    borderRadius: 3,
    overflow: 'hidden',
  },
  telemetryBeam: {
    width: 78,
    height: 3,
    borderRadius: 3,
    opacity: 0.85,
  },
  skeletonCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
  },
  skeletonBarLg: {
    height: 14,
    width: '62%',
    borderRadius: 7,
    backgroundColor: '#E2E8F0',
  },
  skeletonBarMd: {
    height: 10,
    width: '86%',
    borderRadius: 5,
    backgroundColor: '#F1F5F9',
  },
  skeletonBarSm: {
    height: 10,
    width: '45%',
    borderRadius: 5,
    backgroundColor: '#F1F5F9',
  },
});
