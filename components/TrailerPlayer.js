import React, { useState } from 'react';
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Linking,
  Alert,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { SafeAreaView } from 'react-native-safe-area-context';

export function getYouTubeId(value) {
  if (typeof value !== 'string') return null;

  try {
    const url = new URL(value.trim());

    if (!['https:', 'http:'].includes(url.protocol)) {
      return null;
    }

    const host = url.hostname.toLowerCase();
    let id = null;

    if (host === 'youtu.be') {
      id = url.pathname.split('/')[1];
    } else if (
      ['youtube.com', 'www.youtube.com', 'm.youtube.com',
       'www.youtube-nocookie.com'].includes(host)
    ) {
      if (url.pathname === '/watch') {
        id = url.searchParams.get('v');
      } else if (/^\/(embed|shorts|live)\//.test(url.pathname)) {
        id = url.pathname.split('/')[2];
      }
    }

    return /^[A-Za-z0-9_-]{11}$/.test(id || '') ? id : null;
  } catch {
    return null;
  }
}

export default function TrailerPlayer({
  videoId,
  title,
  onClose,
}) {
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const openYouTube = async () => {
    try {
      await Linking.openURL(
        `https://www.youtube.com/watch?v=${videoId}`
      );
    } catch {
      Alert.alert('Thông báo', 'Không thể mở YouTube.');
    }
  };

  const embedUrl =
    `https://www.youtube.com/embed/${videoId}` +
    '?autoplay=1&playsinline=1&controls=1&rel=0';

  return (
    <Modal
      visible
      animationType="fade"
      onRequestClose={onClose}
      supportedOrientations={['portrait', 'landscape']}
    >
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Trailer phim</Text>

          <TouchableOpacity
            style={styles.closeButton}
            onPress={onClose}
          >
            <Text style={styles.closeText}>✕</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.body}>
          <View style={styles.player}>
            {!failed && (
              <WebView
                source={{
                  uri: embedUrl,
                  headers: {
                    Referer: 'https://cinenow-backend-9on6.onrender.com/',
                  },
                }}
                style={styles.webview}
                javaScriptEnabled
                domStorageEnabled
                allowsFullscreenVideo
                allowsInlineMediaPlayback
                mediaPlaybackRequiresUserAction={false}
                onLoadEnd={() => setLoading(false)}
                onError={() => {
                  setLoading(false);
                  setFailed(true);
                }}
                onHttpError={() => {
                  setLoading(false);
                  setFailed(true);
                }}
              />
            )}

            {loading && !failed && (
              <View
                style={styles.loading}
                pointerEvents="none"
              >
                <ActivityIndicator
                  size="large"
                  color="#E50914"
                />
                <Text style={styles.message}>
                  Đang tải trailer...
                </Text>
              </View>
            )}

            {failed && (
              <View style={styles.loading}>
                <Text style={styles.message}>
                  Không thể phát trailer.
                </Text>
              </View>
            )}
          </View>

          <Text style={styles.movieTitle}>{title}</Text>

          <Text style={styles.description}>
            Trailer chính thức của phim
          </Text>

          <TouchableOpacity
            style={styles.youtubeButton}
            onPress={openYouTube}
          >
            <Text style={styles.buttonText}>
              ▶ Mở bằng YouTube
            </Text>
          </TouchableOpacity>

          <Text style={styles.hint}>
            Nếu video không phát được, hãy mở bằng YouTube.
          </Text>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0B0B0B',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '700',
  },
  closeButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: {
    color: '#FFFFFF',
    fontSize: 20,
  },
  body: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  player: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#000000',
    borderRadius: 12,
    overflow: 'hidden',
  },
  webview: {
    flex: 1,
    backgroundColor: '#000000',
  },
  loading: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#111111',
  },
  message: {
    color: '#FFFFFF',
    marginTop: 10,
  },
  movieTitle: {
    color: '#FFFFFF',
    fontSize: 23,
    fontWeight: '800',
    marginTop: 20,
  },
  description: {
    color: '#A1A1AA',
    fontSize: 14,
    marginTop: 6,
  },
  youtubeButton: {
    backgroundColor: '#E50914',
    padding: 15,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 24,
  },
  buttonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
  hint: {
    color: '#71717A',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 12,
  },
});