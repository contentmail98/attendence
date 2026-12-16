import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

/**
 * 1. Academy Emblem Icon (Replacing generic school emoji 🏫)
 * Clean geometric graduation cap & knowledge crest
 */
export function AcademyEmblem({ size = 52, color = '#FFFFFF' }) {
  return (
    <View style={[styles.emblemContainer, { width: size, height: size }]}>
      {/* Cap Diamond Top */}
      <View style={[styles.capTop, { borderColor: color }]} />
      {/* Cap Skull Underneath */}
      <View style={[styles.capSkull, { backgroundColor: color }]} />
      {/* Tassel String */}
      <View style={[styles.capTassel, { backgroundColor: '#FCD34D' }]} />
      {/* Pedestal Base */}
      <View style={[styles.capBase, { backgroundColor: color }]} />
    </View>
  );
}

/**
 * 2. Sound Chime Icon (Replacing generic speaker emoji 🔊)
 * Modern geometric speaker horn with dual audio waves
 */
export function ChimeIcon({ size = 20, color = '#FFFFFF' }) {
  return (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={styles.speakerRow}>
        {/* Speaker back box */}
        <View style={[styles.speakerBox, { backgroundColor: color }]} />
        {/* Speaker cone */}
        <View style={[styles.speakerCone, { borderRightColor: color }]} />
        {/* Sound Waves */}
        <View style={styles.wavesCol}>
          <View style={[styles.waveArcSmall, { borderColor: color }]} />
          <View style={[styles.waveArcBig, { borderColor: color }]} />
        </View>
      </View>
    </View>
  );
}

/**
 * 3. Logout Door Icon (Replacing plain text or default exit)
 */
export function ExitDoorIcon({ size = 16, color = '#FFFFFF' }) {
  return (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      {/* Door frame */}
      <View style={[styles.doorFrame, { borderColor: color }]}>
        {/* Arrow passing through */}
        <View style={[styles.arrowShaft, { backgroundColor: color }]} />
        <View style={[styles.arrowHead, { borderLeftColor: color }]} />
      </View>
    </View>
  );
}

/**
 * 4. Sync Refresh Icon (Replacing generic 🔄)
 */
export function SyncCycleIcon({ size = 16, color = '#4F46E5', isSpinning = false }) {
  return (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={[styles.syncRing, { borderColor: color }]}>
        <View style={[styles.syncPointer, { borderTopColor: color }]} />
      </View>
    </View>
  );
}

/**
 * 5. Punch IN / OUT Custom Directional Icons
 */
export function PunchDirectionIcon({ isEntry = true, size = 24 }) {
  const primaryColor = isEntry ? '#059669' : '#DC2626';
  const bgColor = isEntry ? '#D1FAE5' : '#FEE2E2';

  return (
    <View style={[styles.punchBox, { width: size * 1.6, height: size * 1.6, backgroundColor: bgColor }]}>
      <View style={{ alignItems: 'center', justifyContent: 'center' }}>
        {/* Directional Arrow Bar */}
        <View style={[styles.punchArrowStem, { backgroundColor: primaryColor }]} />
        {/* Arrow Tip */}
        <View
          style={[
            isEntry ? styles.punchArrowDown : styles.punchArrowUp,
            { [isEntry ? 'borderTopColor' : 'borderBottomColor']: primaryColor },
          ]}
        />
      </View>
      <Text style={[styles.punchLabelTag, { color: primaryColor }]}>
        {isEntry ? 'IN' : 'OUT'}
      </Text>
    </View>
  );
}

/**
 * 6. Scanner Device Pin (Replacing generic 📍 pin)
 * Tech-inspired biometric scanner crosshair target
 */
export function ScannerTargetIcon({ size = 14, color = '#64748B' }) {
  return (
    <View style={[styles.targetWrapper, { width: size, height: size }]}>
      <View style={[styles.targetOuterRing, { borderColor: color }]}>
        <View style={[styles.targetCenterDot, { backgroundColor: color }]} />
      </View>
    </View>
  );
}

/**
 * 7. Calendar Date Badge Icon (Replacing generic 📅)
 */
export function CalendarBadgeIcon({ size = 16, color = '#4F46E5' }) {
  return (
    <View style={[styles.calContainer, { width: size, height: size, borderColor: color }]}>
      {/* Top Header Strip */}
      <View style={[styles.calHeader, { backgroundColor: color }]} />
      {/* Grid Dots */}
      <View style={styles.calGrid}>
        <View style={[styles.calDot, { backgroundColor: color }]} />
        <View style={[styles.calDot, { backgroundColor: color }]} />
        <View style={[styles.calDot, { backgroundColor: color }]} />
      </View>
    </View>
  );
}

/**
 * 8. Status Crest (Replacing 🏫, 👋, ⏳ in Today Card)
 */
export function StatusCrest({ status = 'NONE', size = 44 }) {
  if (status === 'ENTRY') {
    return (
      <View style={[styles.crestCircle, { width: size, height: size, backgroundColor: '#DCFCE7', borderColor: '#86EFAC' }]}>
        <View style={styles.checkStemShort} />
        <View style={styles.checkStemLong} />
      </View>
    );
  }

  if (status === 'EXIT') {
    return (
      <View style={[styles.crestCircle, { width: size, height: size, backgroundColor: '#FEE2E2', borderColor: '#FCA5A5' }]}>
        <View style={styles.exitBarOne} />
        <View style={styles.exitBarTwo} />
      </View>
    );
  }

  // Waiting / Neutral
  return (
    <View style={[styles.crestCircle, { width: size, height: size, backgroundColor: '#EDE9FE', borderColor: '#C4B5FD' }]}>
      <View style={styles.clockHour} />
      <View style={styles.clockMinute} />
    </View>
  );
}

/**
 * 9. Custom Empty State Graphic (Replacing generic 📋)
 */
export function EmptyAttendanceGraphic({ size = 70 }) {
  return (
    <View style={[styles.emptyGraphicCircle, { width: size, height: size }]}>
      {/* Card Sheet */}
      <View style={styles.sheetPaper}>
        {/* Clip at top */}
        <View style={styles.sheetClip} />
        {/* Placeholder lines */}
        <View style={styles.sheetLine} />
        <View style={[styles.sheetLine, { width: 22 }]} />
        <View style={[styles.sheetLine, { width: 14 }]} />
      </View>
    </View>
  );
}

/**
 * 10. Back Arrow Icon
 */
export function BackArrowIcon({ size = 18, color = '#FFFFFF' }) {
  return (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: size * 0.55, height: 2.2, backgroundColor: color, position: 'absolute', right: 2, borderRadius: 1 }} />
      <View
        style={{
          width: size * 0.38,
          height: size * 0.38,
          borderLeftWidth: 2.2,
          borderBottomWidth: 2.2,
          borderColor: color,
          transform: [{ rotate: '45deg' }],
          position: 'absolute',
          left: 2,
          borderRadius: 1,
        }}
      />
    </View>
  );
}

/**
 * 11. Home Icon for Dashboard Navigation
 */
export function HomeTabIcon({ size = 20, color = '#4F46E5' }) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: 0,
          height: 0,
          borderLeftWidth: size * 0.45,
          borderRightWidth: size * 0.45,
          borderBottomWidth: size * 0.38,
          borderLeftColor: 'transparent',
          borderRightColor: 'transparent',
          borderBottomColor: color,
        }}
      />
      <View
        style={{
          width: size * 0.65,
          height: size * 0.45,
          backgroundColor: color,
          marginTop: -1,
          borderBottomLeftRadius: 2,
          borderBottomRightRadius: 2,
          alignItems: 'center',
          justifyContent: 'flex-end',
        }}
      >
        <View style={{ width: size * 0.22, height: size * 0.25, backgroundColor: '#FFFFFF', borderTopLeftRadius: 2, borderTopRightRadius: 2 }} />
      </View>
    </View>
  );
}

/**
 * 12. Menu / Hamburger Icon (For opening the Left Sidebar Drawer)
 */
export function MenuIcon({ size = 20, color = '#FFFFFF' }) {
  const barHeight = Math.max(2, Math.round(size * 0.1));
  const barRadius = barHeight / 2;
  const gap = Math.max(3, Math.round(size * 0.18));
  return (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: size * 0.85, height: barHeight, backgroundColor: color, borderRadius: barRadius, marginBottom: gap }} />
      <View style={{ width: size * 0.85, height: barHeight, backgroundColor: color, borderRadius: barRadius, marginBottom: gap }} />
      <View style={{ width: size * 0.85, height: barHeight, backgroundColor: color, borderRadius: barRadius }} />
    </View>
  );
}

/**
 * 13. Chevron Down Icon (For Dropdown Pickers)
 */
export function ChevronDownIcon({ size = 16, color = '#64748B' }) {
  const armWidth = size * 0.35;
  const armThickness = Math.max(2, Math.round(size * 0.12));
  return (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: -size * 0.08 }}>
        <View
          style={{
            width: armWidth,
            height: armThickness,
            backgroundColor: color,
            borderRadius: armThickness / 2,
            transform: [{ rotate: '45deg' }],
            marginRight: -armThickness / 2,
          }}
        />
        <View
          style={{
            width: armWidth,
            height: armThickness,
            backgroundColor: color,
            borderRadius: armThickness / 2,
            transform: [{ rotate: '-45deg' }],
            marginLeft: -armThickness / 2,
          }}
        />
      </View>
    </View>
  );
}

/**
 * 14. Close / Dismiss Icon (✕)
 */
export function CloseIcon({ size = 18, color = '#64748B' }) {
  const barLength = size * 0.75;
  const barThickness = Math.max(2, Math.round(size * 0.12));
  return (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View
        style={{
          position: 'absolute',
          width: barLength,
          height: barThickness,
          backgroundColor: color,
          borderRadius: barThickness / 2,
          transform: [{ rotate: '45deg' }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          width: barLength,
          height: barThickness,
          backgroundColor: color,
          borderRadius: barThickness / 2,
          transform: [{ rotate: '-45deg' }],
        }}
      />
    </View>
  );
}

/**
 * 15. Checkmark Icon (✓)
 */
export function CheckIcon({ size = 16, color = '#4F46E5' }) {
  const shortLen = size * 0.3;
  const longLen = size * 0.6;
  const thickness = Math.max(2, Math.round(size * 0.14));
  return (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: -size * 0.1 }}>
        <View
          style={{
            width: thickness,
            height: shortLen,
            backgroundColor: color,
            borderRadius: thickness / 2,
            transform: [{ rotate: '-45deg' }],
            marginRight: -thickness / 3,
          }}
        />
        <View
          style={{
            width: thickness,
            height: longLen,
            backgroundColor: color,
            borderRadius: thickness / 2,
            transform: [{ rotate: '45deg' }],
            marginLeft: -thickness / 3,
          }}
        />
      </View>
    </View>
  );
}

/**
 * 16. Departure Shield / Early Exit Vector Icon (Replacing 🚨)
 * Crisp security shield with directional exit arrow
 */
export function DepartureShieldIcon({ size = 20, color = '#EF4444' }) {
  const s = size;
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
      {/* Outer Shield Shell */}
      <View
        style={{
          width: s * 0.85,
          height: s * 0.9,
          borderWidth: 1.8,
          borderColor: color,
          borderTopLeftRadius: s * 0.2,
          borderTopRightRadius: s * 0.2,
          borderBottomLeftRadius: s * 0.45,
          borderBottomRightRadius: s * 0.45,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: 'transparent',
        }}
      >
        {/* Centered Exit Arrow */}
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ width: s * 0.35, height: 1.8, backgroundColor: color }} />
          <View
            style={{
              width: s * 0.2,
              height: s * 0.2,
              borderTopWidth: 1.8,
              borderRightWidth: 1.8,
              borderColor: color,
              transform: [{ rotate: '45deg' }],
              marginLeft: -2,
            }}
          />
        </View>
      </View>
    </View>
  );
}

/**
 * 17. Megaphone Notice Vector Icon (Replacing 📢)
 * Modern geometric broadcast speaker horn
 */
export function MegaphoneNoticeIcon({ size = 20, color = '#F59E0B' }) {
  const s = size;
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', transform: [{ rotate: '-15deg' }] }}>
        {/* Back Chamber */}
        <View
          style={{
            width: s * 0.25,
            height: s * 0.35,
            backgroundColor: color,
            borderRadius: 2,
            marginRight: 1,
          }}
        />
        {/* Flare Horn */}
        <View
          style={{
            width: 0,
            height: 0,
            borderTopWidth: s * 0.3,
            borderBottomWidth: s * 0.3,
            borderRightWidth: s * 0.45,
            borderTopColor: 'transparent',
            borderBottomColor: 'transparent',
            borderRightColor: color,
          }}
        />
        {/* Sound Waves */}
        <View style={{ marginLeft: 2, justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.2,
              height: s * 0.35,
              borderRightWidth: 1.8,
              borderTopWidth: 1.8,
              borderBottomWidth: 1.8,
              borderLeftWidth: 0,
              borderColor: color,
              borderTopRightRadius: s * 0.2,
              borderBottomRightRadius: s * 0.2,
            }}
          />
        </View>
      </View>
    </View>
  );
}

/**
 * 18. Schedule Calendar Vector Icon (Replacing 🗓️)
 * Weekly timetable matrix with dual binder loops
 */
export function ScheduleCalendarIcon({ size = 20, color = '#0284C7' }) {
  const s = size;
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
      {/* Binder Loops */}
      <View style={{ flexDirection: 'row', width: s * 0.65, justifyContent: 'space-between', zIndex: 2, marginBottom: -s * 0.08 }}>
        <View style={{ width: 2.2, height: s * 0.22, backgroundColor: color, borderRadius: 1 }} />
        <View style={{ width: 2.2, height: s * 0.22, backgroundColor: color, borderRadius: 1 }} />
      </View>
      {/* Main Calendar Sheet */}
      <View
        style={{
          width: s * 0.85,
          height: s * 0.78,
          borderWidth: 1.8,
          borderColor: color,
          borderRadius: 3,
          backgroundColor: 'transparent',
          overflow: 'hidden',
        }}
      >
        {/* Top Banner Strip */}
        <View style={{ width: '100%', height: s * 0.22, backgroundColor: color }} />
        {/* Schedule Grid Dots */}
        <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', padding: 2, justifyContent: 'space-around', alignItems: 'center' }}>
          <View style={{ width: s * 0.12, height: s * 0.12, backgroundColor: color, borderRadius: 1 }} />
          <View style={{ width: s * 0.12, height: s * 0.12, backgroundColor: color, borderRadius: 1 }} />
          <View style={{ width: s * 0.12, height: s * 0.12, backgroundColor: color, borderRadius: 1 }} />
          <View style={{ width: s * 0.12, height: s * 0.12, backgroundColor: color, borderRadius: 1 }} />
        </View>
      </View>
    </View>
  );
}

/**
 * 19. Grade Clipboard Vector Icon (Replacing 📝)
 * Examination evaluation sheet with header clip and check lines
 */
export function GradeClipboardIcon({ size = 20, color = '#7C3AED' }) {
  const s = size;
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
      {/* Top Clip */}
      <View
        style={{
          width: s * 0.35,
          height: s * 0.12,
          backgroundColor: color,
          borderTopLeftRadius: 2,
          borderTopRightRadius: 2,
          marginBottom: -1,
          zIndex: 2,
        }}
      />
      {/* Board Base */}
      <View
        style={{
          width: s * 0.78,
          height: s * 0.85,
          borderWidth: 1.8,
          borderColor: color,
          borderRadius: 3,
          padding: 2.5,
          alignItems: 'center',
          justifyContent: 'space-around',
        }}
      >
        <View style={{ width: s * 0.45, height: 1.8, backgroundColor: color, borderRadius: 1, marginTop: 2 }} />
        <View style={{ width: s * 0.45, height: 1.8, backgroundColor: color, borderRadius: 1 }} />
        <View style={{ width: s * 0.3, height: 1.8, backgroundColor: color, borderRadius: 1 }} />
      </View>
    </View>
  );
}

/**
 * 20. Attendance Punches Vector Icon (Replacing 📅)
 * Identity biometric card with entry/exit punch lines
 */
export function AttendancePunchesIcon({ size = 20, color = '#4338CA' }) {
  const s = size;
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
      {/* Badge Top Loop */}
      <View
        style={{
          width: s * 0.32,
          height: 2.2,
          backgroundColor: color,
          borderRadius: 1,
          marginBottom: 1.5,
        }}
      />
      {/* ID Badge Card */}
      <View
        style={{
          width: s * 0.8,
          height: s * 0.74,
          borderWidth: 1.8,
          borderColor: color,
          borderRadius: 3.5,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: s * 0.44, height: 1.8, backgroundColor: color, borderRadius: 1, marginBottom: 2.5 }} />
        <View style={{ width: s * 0.28, height: 1.8, backgroundColor: color, borderRadius: 1 }} />
      </View>
    </View>
  );
}

/**
 * 21. Analytics Trend Vector Icon (Replacing 📈)
 * 3-bar performance growth chart with ascending crest
 */
export function AnalyticsTrendIcon({ size = 20, color = '#6366F1' }) {
  const s = size;
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: s * 0.75, width: s * 0.8, justifyContent: 'space-between', paddingBottom: 1, borderBottomWidth: 1.8, borderBottomColor: color }}>
        {/* Bar 1 (Short) */}
        <View style={{ width: s * 0.18, height: s * 0.28, backgroundColor: color, borderRadius: 1 }} />
        {/* Bar 2 (Medium) */}
        <View style={{ width: s * 0.18, height: s * 0.46, backgroundColor: color, borderRadius: 1 }} />
        {/* Bar 3 (Tall) */}
        <View style={{ width: s * 0.18, height: s * 0.65, backgroundColor: color, borderRadius: 1 }} />
      </View>
    </View>
  );
}

/**
 * 22. Sleek Chevron Back Button (For Sub-headers)
 */
export function ChevronBackIcon({ size = 18, color = '#4338CA' }) {
  const s = size;
  const thickness = 2.2;
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: s * 0.45,
          height: s * 0.45,
          borderLeftWidth: thickness,
          borderBottomWidth: thickness,
          borderColor: color,
          transform: [{ rotate: '45deg' }],
          marginLeft: s * 0.12,
          borderRadius: 1,
        }}
      />
    </View>
  );
}

/**
 * 23. Search Magnifier Glass Icon
 */
export function SearchMagnifierIcon({ size = 16, color = '#64748B' }) {
  const s = size;
  const glassSize = Math.round(s * 0.68);
  const handleLen = Math.round(s * 0.38);
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: glassSize,
          height: glassSize,
          borderRadius: glassSize / 2,
          borderWidth: 1.8,
          borderColor: color,
          marginBottom: 2,
          marginRight: 2,
        }}
      />
      <View
        style={{
          position: 'absolute',
          right: 1,
          bottom: 1,
          width: 2,
          height: handleLen,
          backgroundColor: color,
          borderRadius: 1,
          transform: [{ rotate: '-45deg' }],
        }}
      />
    </View>
  );
}

/**
 * 24. Students Directory Vector Icon
 */
export function UsersDirectoryIcon({ size = 20, color = '#4F46E5' }) {
  const s = size;
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: s * 0.36,
          height: s * 0.36,
          borderRadius: s * 0.18,
          backgroundColor: color,
          marginBottom: s * 0.08,
        }}
      />
      <View
        style={{
          width: s * 0.72,
          height: s * 0.34,
          borderTopLeftRadius: s * 0.34,
          borderTopRightRadius: s * 0.34,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

/**
 * 25. Faculty Members Vector Icon
 */
export function FacultyTieIcon({ size = 20, color = '#7C3AED' }) {
  const s = size;
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: s * 0.36,
          height: s * 0.36,
          borderRadius: s * 0.18,
          borderWidth: 1.8,
          borderColor: color,
          marginBottom: s * 0.08,
        }}
      />
      <View
        style={{
          width: s * 0.72,
          height: s * 0.36,
          borderTopLeftRadius: s * 0.3,
          borderTopRightRadius: s * 0.3,
          borderWidth: 1.8,
          borderBottomWidth: 0,
          borderColor: color,
        }}
      />
    </View>
  );
}

/**
 * 26. Live Biometric Pulse Icon
 */
export function LivePulseIcon({ size = 20, color = '#059669' }) {
  const s = size;
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: s * 0.84,
          height: s * 0.84,
          borderRadius: s * 0.42,
          borderWidth: 1.8,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            width: s * 0.42,
            height: s * 0.42,
            borderRadius: s * 0.21,
            backgroundColor: color,
          }}
        />
      </View>
    </View>
  );
}

/**
 * 27. Edit Pencil Icon
 */
export function EditPencilIcon({ size = 14, color = '#4F46E5' }) {
  const s = size;
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: s * 0.72,
          height: Math.max(3, s * 0.24),
          backgroundColor: color,
          borderRadius: 1.5,
          transform: [{ rotate: '-45deg' }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          left: s * 0.14,
          bottom: s * 0.14,
          width: s * 0.2,
          height: s * 0.2,
          backgroundColor: color,
          transform: [{ rotate: '-45deg' }],
        }}
      />
    </View>
  );
}

/**
 * 28. Trash Delete Icon
 */
export function TrashDeleteIcon({ size = 14, color = '#DC2626' }) {
  const s = size;
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: s * 0.34,
          height: 1.8,
          backgroundColor: color,
          borderRadius: 1,
          marginBottom: 1.5,
        }}
      />
      <View
        style={{
          width: s * 0.72,
          height: 1.8,
          backgroundColor: color,
          borderRadius: 1,
          marginBottom: 1.5,
        }}
      />
      <View
        style={{
          width: s * 0.56,
          height: s * 0.52,
          borderWidth: 1.6,
          borderTopWidth: 0,
          borderColor: color,
          borderBottomLeftRadius: 2,
          borderBottomRightRadius: 2,
          flexDirection: 'row',
          justifyContent: 'space-evenly',
          alignItems: 'center',
          paddingBottom: 1,
        }}
      >
        <View style={{ width: 1.4, height: s * 0.28, backgroundColor: color }} />
        <View style={{ width: 1.4, height: s * 0.28, backgroundColor: color }} />
      </View>
    </View>
  );
}

/**
 * 29. Billing Receipt Icon (Course Fees & Payslips)
 */
export function BillingReceiptIcon({ size = 20, color = '#4F46E5' }) {
  const s = size;
  return (
    <View
      style={{
        width: s * 0.72,
        height: s * 0.88,
        borderWidth: 1.8,
        borderColor: color,
        borderRadius: 4,
        padding: s * 0.12,
        justifyContent: 'space-evenly',
        backgroundColor: 'transparent',
      }}
    >
      <View style={{ width: '75%', height: 2, backgroundColor: color, borderRadius: 1 }} />
      <View style={{ width: '100%', height: 1.8, backgroundColor: color, borderRadius: 1, opacity: 0.8 }} />
      <View style={{ width: '60%', height: 1.8, backgroundColor: color, borderRadius: 1, opacity: 0.8 }} />
    </View>
  );
}

/**
 * 30. Faculty Payslip / Wallet Icon
 */
export function PayslipWalletIcon({ size = 20, color = '#059669' }) {
  const s = size;
  return (
    <View
      style={{
        width: s * 0.88,
        height: s * 0.66,
        borderWidth: 1.8,
        borderColor: color,
        borderRadius: 5,
        justifyContent: 'center',
        alignItems: 'flex-end',
        paddingRight: 2.5,
      }}
    >
      <View
        style={{
          width: s * 0.3,
          height: s * 0.24,
          borderWidth: 1.5,
          borderColor: color,
          borderRadius: 3,
          backgroundColor: color + '22',
        }}
      />
    </View>
  );
}

/**
 * 31. Company & Marketing Expense Chart Icon
 */
export function ExpenseChartIcon({ size = 20, color = '#DB2777' }) {
  const s = size;
  return (
    <View
      style={{
        width: s * 0.86,
        height: s * 0.78,
        borderBottomWidth: 1.8,
        borderLeftWidth: 1.8,
        borderColor: color,
        flexDirection: 'row',
        alignItems: 'flex-end',
        justifyContent: 'space-evenly',
        paddingHorizontal: 2,
        paddingBottom: 1.5,
      }}
    >
      <View style={{ width: 2.8, height: s * 0.28, backgroundColor: color, borderRadius: 1 }} />
      <View style={{ width: 2.8, height: s * 0.52, backgroundColor: color, borderRadius: 1 }} />
      <View style={{ width: 2.8, height: s * 0.38, backgroundColor: color, borderRadius: 1 }} />
    </View>
  );
}

/**
 * 32. Security Shield Lock Icon (OTP / Device Protection)
 */
export function ShieldLockIcon({ size = 20, color = '#D97706' }) {
  const s = size;
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: s * 0.42,
          height: s * 0.28,
          borderWidth: 1.8,
          borderBottomWidth: 0,
          borderColor: color,
          borderTopLeftRadius: s * 0.22,
          borderTopRightRadius: s * 0.22,
          marginBottom: -1,
        }}
      />
      <View
        style={{
          width: s * 0.64,
          height: s * 0.48,
          borderWidth: 1.8,
          borderColor: color,
          borderRadius: 4,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: 3.5, height: 3.5, borderRadius: 2, backgroundColor: color }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // 1. Academy Emblem
  emblemContainer: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  capTop: {
    width: 26,
    height: 12,
    borderWidth: 2,
    borderRadius: 2,
    transform: [{ rotate: '45deg' }],
  },
  capSkull: {
    width: 14,
    height: 7,
    borderBottomLeftRadius: 5,
    borderBottomRightRadius: 5,
    marginTop: -2,
  },
  capTassel: {
    position: 'absolute',
    right: 8,
    top: 14,
    width: 2,
    height: 9,
    borderRadius: 1,
  },
  capBase: {
    width: 20,
    height: 2,
    marginTop: 4,
    borderRadius: 1,
  },

  // 2. Chime
  speakerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  speakerBox: {
    width: 5,
    height: 7,
    borderTopLeftRadius: 1,
    borderBottomLeftRadius: 1,
  },
  speakerCone: {
    width: 0,
    height: 0,
    borderTopWidth: 6,
    borderBottomWidth: 6,
    borderRightWidth: 7,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
  },
  wavesCol: {
    marginLeft: 3,
    justifyContent: 'center',
    alignItems: 'center',
  },
  waveArcSmall: {
    position: 'absolute',
    width: 8,
    height: 8,
    borderRadius: 4,
    borderRightWidth: 2,
    borderTopWidth: 2,
    borderColor: 'transparent',
    transform: [{ rotate: '45deg' }],
  },
  waveArcBig: {
    width: 13,
    height: 13,
    borderRadius: 6.5,
    borderRightWidth: 2,
    borderTopWidth: 2,
    borderColor: 'transparent',
    transform: [{ rotate: '45deg' }],
  },

  // 3. Exit Door
  doorFrame: {
    width: 14,
    height: 14,
    borderWidth: 1.5,
    borderRightWidth: 0,
    borderRadius: 2,
    justifyContent: 'center',
  },
  arrowShaft: {
    position: 'absolute',
    left: 4,
    width: 10,
    height: 1.5,
  },
  arrowHead: {
    position: 'absolute',
    right: -4,
    width: 0,
    height: 0,
    borderTopWidth: 3,
    borderBottomWidth: 3,
    borderLeftWidth: 4,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
  },

  // 4. Sync
  syncRing: {
    width: 13,
    height: 13,
    borderRadius: 6.5,
    borderWidth: 1.8,
    borderRightColor: 'transparent',
    borderBottomColor: 'transparent',
    justifyContent: 'flex-start',
    alignItems: 'flex-end',
  },
  syncPointer: {
    width: 0,
    height: 0,
    borderLeftWidth: 3,
    borderRightWidth: 3,
    borderTopWidth: 4,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    marginTop: -2,
    marginRight: -1,
  },

  // 5. Punch Direction Box
  punchBox: {
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 4,
  },
  punchArrowStem: {
    width: 3,
    height: 8,
    borderRadius: 1.5,
  },
  punchArrowDown: {
    width: 0,
    height: 0,
    borderLeftWidth: 4,
    borderRightWidth: 4,
    borderTopWidth: 5,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  punchArrowUp: {
    width: 0,
    height: 0,
    borderLeftWidth: 4,
    borderRightWidth: 4,
    borderBottomWidth: 5,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  punchLabelTag: {
    fontSize: 9,
    fontWeight: '900',
    marginTop: 2,
    letterSpacing: 0.5,
  },

  // 6. Scanner Target
  targetWrapper: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  targetOuterRing: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 1.5,
    justifyContent: 'center',
    alignItems: 'center',
  },
  targetCenterDot: {
    width: 3.5,
    height: 3.5,
    borderRadius: 2,
  },

  // 7. Calendar
  calContainer: {
    borderWidth: 1.5,
    borderRadius: 3.5,
    overflow: 'hidden',
  },
  calHeader: {
    height: 4,
    width: '100%',
  },
  calGrid: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-evenly',
    alignItems: 'center',
  },
  calDot: {
    width: 2,
    height: 2,
    borderRadius: 1,
  },

  // 8. Status Crest
  crestCircle: {
    borderRadius: 22,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkStemShort: {
    position: 'absolute',
    width: 3,
    height: 8,
    backgroundColor: '#059669',
    borderRadius: 1.5,
    transform: [{ rotate: '-45deg' }],
    left: 14,
    top: 20,
  },
  checkStemLong: {
    position: 'absolute',
    width: 3,
    height: 16,
    backgroundColor: '#059669',
    borderRadius: 1.5,
    transform: [{ rotate: '45deg' }],
    left: 21,
    top: 13,
  },
  exitBarOne: {
    position: 'absolute',
    width: 3,
    height: 18,
    backgroundColor: '#DC2626',
    borderRadius: 1.5,
    transform: [{ rotate: '45deg' }],
  },
  exitBarTwo: {
    position: 'absolute',
    width: 3,
    height: 18,
    backgroundColor: '#DC2626',
    borderRadius: 1.5,
    transform: [{ rotate: '-45deg' }],
  },
  clockHour: {
    position: 'absolute',
    width: 2.5,
    height: 9,
    backgroundColor: '#6366F1',
    borderRadius: 1.5,
    top: 13,
  },
  clockMinute: {
    position: 'absolute',
    width: 7,
    height: 2.5,
    backgroundColor: '#6366F1',
    borderRadius: 1.5,
    left: 20,
    top: 20,
  },

  // 9. Empty State
  emptyGraphicCircle: {
    borderRadius: 35,
    backgroundColor: '#EEF2FF',
    borderWidth: 2,
    borderColor: '#C7D2FE',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  sheetPaper: {
    width: 30,
    height: 38,
    backgroundColor: '#FFFFFF',
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: '#818CF8',
    padding: 4,
    alignItems: 'center',
  },
  sheetClip: {
    width: 12,
    height: 4,
    backgroundColor: '#4F46E5',
    borderRadius: 2,
    marginBottom: 5,
  },
  sheetLine: {
    width: 20,
    height: 2.5,
    backgroundColor: '#C7D2FE',
    borderRadius: 1.5,
    marginBottom: 3.5,
  },
});
