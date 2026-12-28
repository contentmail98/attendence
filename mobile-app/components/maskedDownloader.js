import React from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

function sanitizeLocalFilename(rawName, fallback = 'document.pdf') {
  const clean = String(rawName || fallback)
    .replace(/[^\x20-\x7E]+/g, '_')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .trim();
  return clean || fallback;
}

function guessMimeFromName(name) {
  const low = String(name || '').toLowerCase();
  if (low.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (low.endsWith('.xls')) return 'application/vnd.ms-excel';
  if (low.endsWith('.csv')) return 'text/csv';
  if (low.endsWith('.pdf')) return 'application/pdf';
  if (low.endsWith('.webp')) return 'image/webp';
  if (low.endsWith('.png')) return 'image/png';
  if (low.endsWith('.jpg') || low.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/pdf';
}

function isImageMime(mime, fileName) {
  const m = String(mime || '').toLowerCase();
  const f = String(fileName || '').toLowerCase();
  return (
    m.startsWith('image/') ||
    f.endsWith('.webp') ||
    f.endsWith('.png') ||
    f.endsWith('.jpg') ||
    f.endsWith('.jpeg')
  );
}

/**
 * Download and open/share a file silently inside the app without exposing the backend URL in a browser address bar.
 * For images, invokes `onPreviewImage({ uri, title, fileName, mimeType })` if provided.
 */
export async function downloadAndOpenMaskedDocument({
  url,
  fileName = 'document.pdf',
  title = 'Document',
  headers = {},
  onPreviewImage = null,
}) {
  if (!url) {
    Alert.alert('Unavailable', 'Document link is not available yet.');
    return;
  }

  const safeName = sanitizeLocalFilename(fileName, 'document.pdf');

  // Web: fetch as Blob -> ObjectURL download/open (never opens raw onrender.com URL in tab)
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    const res = await fetch(url, headers && Object.keys(headers).length ? { headers } : undefined);
    if (!res.ok) {
      let detail = `Failed to load document (${res.status})`;
      try {
        const err = await res.json();
        if (err?.detail) detail = err.detail;
      } catch (e) {}
      throw new Error(detail);
    }
    const blob = await res.blob();
    const mime = blob.type || res.headers.get('content-type') || guessMimeFromName(safeName);
    const blobUrl = URL.createObjectURL(blob);
    if (isImageMime(mime, safeName) && onPreviewImage) {
      onPreviewImage({ uri: blobUrl, title, fileName: safeName, mimeType: mime, isBlobUrl: true });
      return;
    }
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = safeName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 8000);
    return;
  }

  // Native iOS / Android: download silently into private app cache
  let localUri = '';
  let resolvedMime = guessMimeFromName(safeName);
  let fileObj = null;

  try {
    const FS = require('expo-file-system');
    if (FS?.File && FS?.Paths) {
      const targetFile = new FS.File(FS.Paths.cache, `${Date.now()}_${safeName}`);
      fileObj = await FS.File.downloadFileAsync(url, targetFile, {
        idempotent: true,
        headers: headers && Object.keys(headers).length ? headers : undefined,
      });
      localUri = fileObj?.uri || targetFile.uri;
      if (fileObj?.type) resolvedMime = fileObj.type;
    } else {
      throw new Error('Try legacy FS');
    }
  } catch (modernErr) {
    // Fallback to legacy downloadAsync or fetch->base64 write if needed
    const msg = String(modernErr?.message || '');
    if (msg.includes('UnableToDownload') || /\b(401|403|404|500)\b/.test(msg)) {
      let statusCode = null;
      let detail = '';
      try {
        const probe = await fetch(url, headers && Object.keys(headers).length ? { headers } : undefined);
        statusCode = probe.status;
        const txt = await probe.text();
        try {
          const parsed = JSON.parse(txt);
          if (parsed?.detail) detail = String(parsed.detail);
        } catch (e) {}
      } catch (e) {}
      if (statusCode === 404) {
        throw new Error(
          detail || 'Endpoint or document not found on server (404). Make sure latest backend updates are deployed to Render.'
        );
      }
      if (statusCode === 401 || statusCode === 403) {
        throw new Error(detail || `Access denied (${statusCode}). Please log out and sign in again.`);
      }
      throw new Error(
        detail || (statusCode ? `Server returned HTTP ${statusCode}.` : 'Could not fetch document from server. Please check access or try again.')
      );
    }
    let LegacyFS = null;
    try {
      LegacyFS = require('expo-file-system/legacy');
    } catch (e) {
      try {
        LegacyFS = require('expo-file-system');
      } catch (e2) {}
    }
    if (!LegacyFS?.downloadAsync || !LegacyFS?.cacheDirectory) {
      throw new Error('Local file download is unavailable on this device.');
    }
    const dest = `${LegacyFS.cacheDirectory}${Date.now()}_${safeName}`;
    const dlRes = await LegacyFS.downloadAsync(url, dest, { headers });
    if (dlRes.status < 200 || dlRes.status >= 300) {
      throw new Error(`Document request failed (${dlRes.status}).`);
    }
    localUri = dlRes.uri;
    const ct = dlRes.headers?.['content-type'] || dlRes.headers?.['Content-Type'];
    if (ct) resolvedMime = ct.split(';')[0].trim();
  }

  if (!localUri) {
    throw new Error('Failed to save document locally.');
  }

  // Image files open straight in our clean URL-free in-app image lightbox
  if (isImageMime(resolvedMime, safeName) && onPreviewImage) {
    onPreviewImage({
      uri: localUri,
      title,
      fileName: safeName,
      mimeType: resolvedMime,
    });
    return;
  }

  // PDFs & Documents: try native OS File.preview first (zero URL!), else native Share / Open With sheet
  try {
    const FS = require('expo-file-system');
    if (fileObj && FS?.File?.canPreview && FS?.File?.preview) {
      const can = await FS.File.canPreview(fileObj).catch(() => false);
      if (can) {
        await FS.File.preview(fileObj, { title: title || safeName, mimeType: resolvedMime });
        return;
      }
    }
  } catch (e) {}

  let Sharing = null;
  try {
    Sharing = require('expo-sharing');
  } catch (e) {}

  if (Sharing && (await Sharing.isAvailableAsync().catch(() => false))) {
    await Sharing.shareAsync(localUri, {
      mimeType: resolvedMime || 'application/pdf',
      dialogTitle: title || safeName,
      UTI: resolvedMime === 'application/pdf' ? 'com.adobe.pdf' : undefined,
    });
    return;
  }

  throw new Error('No PDF viewer or share sheet available on this device.');
}

/**
 * Clean URL-free In-App Lightbox Modal for downloaded Images + Download Progress Spinner.
 */
export function MaskedDocumentPreviewModal({
  loading = false,
  preview = null, // { uri, title, fileName, mimeType }
  onClose,
}) {
  const handleShareLocal = async () => {
    if (!preview?.uri) return;
    try {
      const Sharing = require('expo-sharing');
      if (Sharing && (await Sharing.isAvailableAsync().catch(() => false))) {
        await Sharing.shareAsync(preview.uri, {
          mimeType: preview.mimeType || 'image/webp',
          dialogTitle: preview.title || 'Save / Share Document',
        });
        return;
      }
    } catch (e) {}
    Alert.alert('Saved', `File cached locally as ${preview.fileName}`);
  };

  return (
    <>
      <Modal visible={loading} transparent animationType="fade" onRequestClose={() => {}}>
        <View style={styles.loadingBackdrop}>
          <View style={styles.loadingCard}>
            <ActivityIndicator size="large" color="#4F46E5" />
            <Text style={styles.loadingTxt}>Preparing secure file...</Text>
          </View>
        </View>
      </Modal>

      <Modal visible={!!preview} transparent={false} animationType="slide" onRequestClose={onClose}>
        <View style={styles.viewerContainer}>
          <View style={styles.viewerHeader}>
            <TouchableOpacity onPress={onClose} style={styles.viewerCloseBtn}>
              <Text style={styles.viewerCloseTxt}>✕ Close</Text>
            </TouchableOpacity>
            <Text style={styles.viewerTitle} numberOfLines={1}>
              {preview?.title || preview?.fileName || 'Document'}
            </Text>
            <TouchableOpacity onPress={handleShareLocal} style={styles.viewerShareBtn}>
              <Text style={styles.viewerShareTxt}>Save / Share</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.viewerBody}>
            {preview?.uri ? (
              <Image source={{ uri: preview.uri }} style={styles.viewerImage} resizeMode="contain" />
            ) : null}
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  loadingBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingVertical: 20,
    paddingHorizontal: 26,
    alignItems: 'center',
    gap: 10,
  },
  loadingTxt: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  viewerContainer: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  viewerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: Platform.OS === 'android' ? 44 : 52,
    paddingBottom: 14,
    paddingHorizontal: 14,
    backgroundColor: '#1E293B',
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
    gap: 8,
  },
  viewerTitle: {
    flex: 1,
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '800',
    textAlign: 'center',
  },
  viewerCloseBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  viewerCloseTxt: {
    color: '#F8FAFC',
    fontSize: 12,
    fontWeight: '800',
  },
  viewerShareBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#4F46E5',
  },
  viewerShareTxt: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  viewerBody: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
  },
  viewerImage: {
    width: '100%',
    height: '100%',
  },
});
