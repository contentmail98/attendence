import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const parser = require("../mobile-app/node_modules/@babel/parser");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// 1. Verify MobileClassroomStory ("story board") is removed and all JSX modules parse cleanly
assert.equal(
  fs.existsSync(path.join(ROOT, "mobile-app/components/MobileClassroomStory.js")),
  false,
  "Old storyboard component should be removed"
);

const jsxFiles = [
  "mobile-app/App.js",
  "mobile-app/components/AnimatedPrimitives.js",
  "mobile-app/components/PunchDetailBottomSheet.js",
  "mobile-app/components/TeacherFinanceScreens.js",
  "mobile-app/components/ParentBillingCard.js",
  "mobile-app/components/maskedDownloader.js",
];

for (const rel of jsxFiles) {
  const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
  parser.parse(src, { sourceType: "module", plugins: ["jsx"] });
}
const appSrc = fs.readFileSync(path.join(ROOT, "mobile-app/App.js"), "utf8");
assert.equal(appSrc.includes("MobileClassroomStory"), false, "App.js must not reference storyboard");

// Extract pure helper functions from AnimatedPrimitives.js & PunchDetailBottomSheet.js to unit test
const animSrc = fs.readFileSync(path.join(ROOT, "mobile-app/components/AnimatedPrimitives.js"), "utf8");
const sheetSrc = fs.readFileSync(path.join(ROOT, "mobile-app/components/PunchDetailBottomSheet.js"), "utf8");

function extractFn(src, name) {
  const idx = src.indexOf(`export function ${name}(`);
  assert.ok(idx >= 0, `Function ${name} not found`);
  let depth = 0;
  let started = false;
  for (let i = idx; i < src.length; i++) {
    if (src[i] === "{") { depth++; started = true; }
    else if (src[i] === "}") { depth--; }
    if (started && depth === 0) {
      return src.slice(idx, i + 1).replace(/^export /, "");
    }
  }
  throw new Error(`Could not extract ${name}`);
}

const helpers = new Function(
  `${extractFn(animSrc, "resolveSwipeDecision")}\n${extractFn(animSrc, "getTransitionConfig")}\n${extractFn(sheetSrc, "resolveSheetDismissGesture")}\nreturn { resolveSwipeDecision, getTransitionConfig, resolveSheetDismissGesture };`
)();

const { resolveSwipeDecision, getTransitionConfig, resolveSheetDismissGesture } = helpers;

// 2. Touch gesture tests: short drag cancels, threshold drag & flick commit, boundaries clamp
assert.deepEqual(resolveSwipeDecision(-30, -0.1, 390, 1, 5), { nextIndex: 1, direction: 0, committed: false });
assert.deepEqual(resolveSwipeDecision(-110, -0.15, 390, 1, 5), { nextIndex: 2, direction: 1, committed: true });
assert.deepEqual(resolveSwipeDecision(26, 0.55, 390, 2, 5), { nextIndex: 1, direction: -1, committed: true });
assert.deepEqual(resolveSwipeDecision(150, 0.8, 390, 0, 5), { nextIndex: 0, direction: 0, committed: false });
assert.deepEqual(resolveSwipeDecision(-150, -0.8, 390, 4, 5), { nextIndex: 4, direction: 0, committed: false });

// Touch drag-to-dismiss bottom sheet tests
assert.equal(resolveSheetDismissGesture(42, 0.2), false);
assert.equal(resolveSheetDismissGesture(118, 0.15), true);
assert.equal(resolveSheetDismissGesture(32, 0.82), true);

// 3. Reduced motion tests
const normalMotion = getTransitionConfig(false);
const reducedMotion = getTransitionConfig(true);
assert.equal(normalMotion.useLateralSlide, true);
assert.equal(normalMotion.allowOvershoot, true);
assert.equal(reducedMotion.useLateralSlide, false);
assert.equal(reducedMotion.allowOvershoot, false);
assert.equal(reducedMotion.slideDuration, 0);
assert.equal(reducedMotion.springBounciness, 0);

// 4. Keyboard & Accessibility assertions
assert.ok(animSrc.includes("ev.key === 'ArrowRight'") && animSrc.includes("ev.key === 'ArrowLeft'"), "Keyboard arrow navigation present");
assert.ok(animSrc.includes("tag === 'input' || tag === 'textarea'"), "Keyboard navigation skips form inputs");
assert.ok(animSrc.includes('accessibilityRole="tab"') && animSrc.includes('accessibilityRole="tablist"'), "Tab semantics present");
assert.ok(sheetSrc.includes("e.key === 'Escape'") && sheetSrc.includes("onRequestClose={dismissAnimated}"), "Escape / Back key dismissal present");
assert.ok(animSrc.includes("AccessibilityInfo.isReduceMotionEnabled"), "Reduced motion listener present");

// 5. Responsive layout, Drawer Logout visibility & Home/Landing animations in App.js
assert.ok(appSrc.includes("Animated,") && appSrc.includes("useReducedMotion"), "Animated & useReducedMotion imported in App.js");
assert.ok(appSrc.includes("BiometricRadarBeacon") && appSrc.includes("LiveGateTelemetryStrip"), "Landing & Home animations present");
assert.ok(appSrc.includes("drawerLogoutBar") && appSrc.includes("minWidth: 0"), "Pinned drawer Logout & header minWidth: 0 fix present");

// 6. Masked Downloads check (no direct Linking.openURL on document/PDF endpoints)
const tfSrc = fs.readFileSync(path.join(ROOT, "mobile-app/components/TeacherFinanceScreens.js"), "utf8");
const pbSrc = fs.readFileSync(path.join(ROOT, "mobile-app/components/ParentBillingCard.js"), "utf8");
assert.equal(tfSrc.includes("Linking.openURL"), false, "TeacherFinanceScreens must use masked downloader");
assert.equal(pbSrc.includes("Linking.openURL"), false, "ParentBillingCard must use masked downloader");
assert.equal(appSrc.includes("Linking.openURL(`${SERVER_URL}${test.question_paper_url}`)"), false, "QP view must use masked downloader");
assert.equal(appSrc.includes("Linking.openURL(`${SERVER_URL}${t.address_doc_url}"), false, "ID proof must use masked downloader");

// 7. Unified tabs, Bulk Entry Vault, Batch Cumulative Excel Export & Enquiries UI fixes
assert.ok(appSrc.includes("Students & Batches") && appSrc.includes("Faculty & Payslips"), "Unified Students & Faculty tabs present in App.js");
assert.ok(appSrc.includes("Cumulative Test Score (Batch-Wise)") && appSrc.includes("Export Excel (.xlsx)"), "Batch cumulative test score & Excel export present in App.js");
assert.ok(tfSrc.includes("Bulk Entry (") && tfSrc.includes("Upload Bulk Data (Excel / PDF / Photo)"), "Bulk Entry vault present in TeacherFinanceScreens.js");
assert.ok(tfSrc.includes("key: 'leads'") && tfSrc.includes("key: 'bulk'"), "Enquiries AnimatedSegmentedPill options use explicit unique keys");
assert.ok(appSrc.includes("key: 'directory'") && appSrc.includes("key: 'classes'") && appSrc.includes("key: 'payslips'"), "Unified tabs AnimatedSegmentedPill options use explicit unique keys");
assert.ok(animSrc.includes("opt?.key ?? opt?.value"), "AnimatedSegmentedPill safely resolves key or value");
assert.ok(appSrc.includes("teacherData?.is_payroll_admin && t.salary_visible !== false"), "Net salary hidden from non-admin faculty on mobile");
assert.ok(tfSrc.includes("numberOfLines={1}") && tfSrc.includes('placeholderTextColor="#475569"'), "Enquiries KPI single-line and contrast fixes present");

const portalHtml = fs.readFileSync(path.join(ROOT, "templates/institute_portal.html"), "utf8");
assert.ok(appSrc.includes("paginated=true") && appSrc.includes("Older ›") && portalHtml.includes("goToLivePunchPage") && portalHtml.includes("livePunchSince"), "Low-traffic paginated punch history & date filters present on mobile & web");
assert.ok(animSrc.includes("export function SkeletonCardList") && tfSrc.includes("<SkeletonCardList") && tfSrc.includes("debouncedSearchQ"), "Mobile SkeletonCardList, optimistic rollback, and debounced enquiries search present");
assert.ok(tfSrc.includes("type: '*/*'") && tfSrc.includes("Rebuild App for Excel / PDF Picker"), "Bulk DocumentPicker uses '*/*' with FormData fallback and clear old-APK alert");
assert.ok(portalHtml.includes("Students &amp; Batches") && portalHtml.includes("Faculty &amp; Payslips"), "Unified tabs present in web portal");
assert.ok(portalHtml.includes("Bulk Entry Vault (Excel / PDF / Photo)") && portalHtml.includes("exportBatchCumulativeExcelWeb"), "Web portal Bulk Entry & Excel export present");

// 8. Dynamic institute logo in mobile header/drawer + web portals & removed bulk header counters
const parentHtml = fs.readFileSync(path.join(ROOT, "templates/parent_app.html"), "utf8");
assert.ok(appSrc.includes("function InstituteAvatarBadge(") && appSrc.includes("logoUri={userProfile.logoUrl}"), "InstituteAvatarBadge used in mobile headers & drawer");
assert.ok(appSrc.includes("fetchInstituteMeta(c);") && appSrc.includes("fetchInstituteMeta(instituteCode)"), "Mobile app keeps instituteMeta logo synced on load & refresh");
assert.ok(portalHtml.includes("portalHeaderLogoImg") && portalHtml.includes("applyPortalHeaderBranding"), "Institute portal header displays dynamic uploaded logo");
assert.ok(parentHtml.includes("renderParentHeaderAvatar") && parentHtml.includes("institute_logo_url"), "Parent web portal header displays dynamic uploaded logo");
assert.equal(tfSrc.includes("formatCompactBytes(bulkSummary.stored_bytes)"), false, "Mobile bulk upload header KPI counter row removed");
assert.equal(portalHtml.includes("id=\"bulkStatCount\""), false, "Web bulk upload header KPI counter row removed");
assert.equal(tfSrc.includes("% saved)"), false, "Mobile bulk archive compression number line removed");
assert.equal(portalHtml.includes("% saved)"), false, "Web bulk archive compression number line removed");

// 9. Per-teacher module permissions (Billing/Enquiries/Expenses) & Leave Tracker + Admin approval
assert.ok(appSrc.includes("teacherData?.can_access_billing") && appSrc.includes("teacherData?.can_access_expenses") && appSrc.includes("teacherData?.can_access_enquiries"), "Mobile app gates Billing/Expenses/Enquiries by admin-assigned permissions");
assert.ok(appSrc.includes("ASSIGN MODULE ACCESS") && appSrc.includes("TeacherLeavesScreen") && appSrc.includes("Leave Applied:"), "Mobile app includes Admin module assignment toggles, Leave Applied badge, and Leave Tracker");
assert.ok(tfSrc.includes("export function TeacherLeavesScreen") && tfSrc.includes("Approve Leave") && tfSrc.includes("Annual Leave Record"), "TeacherFinanceScreens exports TeacherLeavesScreen with Admin approval and annual record");
assert.ok(tfSrc.includes("function fetchWithTimeout("), "TeacherFinanceScreens defines fetchWithTimeout locally");
assert.ok(portalHtml.includes("syncPortalModuleTabsVisibility") && portalHtml.includes("teacher_can_billing") && portalHtml.includes("fetchTeacherLeavesWeb"), "Web portal includes module tab visibility guard, faculty permission checkboxes, and Leave Tracker");

// Parse every inline <script> tag in institute_portal.html and parent_app.html with Babel JS parser to catch syntax bugs
for (const htmlSrc of [portalHtml, parentHtml]) {
  const scriptMatches = [...htmlSrc.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi)];
  for (const m of scriptMatches) {
    if (m[0].includes(" src=")) continue;
    parser.parse(m[1], { sourceType: "script" });
  }
}

console.log("ALL MOBILE & WEB INTERACTION CHECKS PASSED (Touch, Keyboard, Reduced Motion, Responsive Header/Drawer, Masked Downloads, Unified Tabs, Bulk Vault, Excel Export, JSX)");
