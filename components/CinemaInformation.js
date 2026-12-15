import { SafeAreaView } from 'react-native-safe-area-context';
import React, {
  useState,
  useEffect,
  useCallback,
  useRef,
} from 'react';

import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  StatusBar,
  RefreshControl,
  AppState,
} from 'react-native';

import { fetchPrimaryCinema } from '../api';
import CinemaDistance from './CinemaDistance';

export function useCinemaInformation(refreshKey = 0) {
  const [cinema, setCinema] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const requestRef = useRef(null);
  const mountedRef = useRef(false);

  const reload = useCallback(async () => {
    if (!mountedRef.current) return;

    requestRef.current?.abort();

    const controller = new AbortController();
    requestRef.current = controller;

    setLoading(true);
    setError(null);

    try {
      const data = await fetchPrimaryCinema({
        signal: controller.signal,
      });

      if (
        mountedRef.current &&
        requestRef.current === controller &&
        !controller.signal.aborted
      ) {
        setCinema(data);
      }
    } catch (err) {
      if (
        mountedRef.current &&
        requestRef.current === controller &&
        !controller.signal.aborted
      ) {
        setCinema(null);
        setError(
          'Chưa thể cập nhật thông tin rạp. Vui lòng thử lại.'
        );
      }
    } finally {
      if (
        mountedRef.current &&
        requestRef.current === controller
      ) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    reload();

    const subscription = AppState.addEventListener(
      'change',
      state => {
        if (state === 'active') reload();
      }
    );

    return () => {
      mountedRef.current = false;
      requestRef.current?.abort();
      requestRef.current = null;
      subscription.remove();
    };
  }, [reload, refreshKey]);

  return { cinema, loading, error, reload };
}

function getAddress(cinema) {
  return [
    cinema.address,
    cinema.district,
    cinema.city,
  ].filter(Boolean).join(', ');
}

function CinemaStatus({ cinema, loading }) {
  if (loading) {
    return (
      <Text style={styles.muted}>
        Đang cập nhật trạng thái...
      </Text>
    );
  }

  const isOpen = cinema.operatingStatus === 'OPEN';

  return (
    <View style={styles.statusRow}>
      <View
        style={[
          styles.statusDot,
          {
            backgroundColor: isOpen
              ? '#4ADE80'
              : '#FF646E',
          },
        ]}
      />

      <Text
        style={[
          styles.statusText,
          {
            color: isOpen
              ? '#4ADE80'
              : '#FF646E',
          },
        ]}
      >
        {isOpen
          ? 'Đang hoạt động'
          : 'Tạm ngừng hoạt động'}
      </Text>
    </View>
  );
}

function ClosureNotice({ cinema, loading }) {
  if (
    loading ||
    cinema.operatingStatus !== 'CLOSED'
  ) {
    return null;
  }

  return (
    <View style={styles.notice}>
      <Text style={styles.noticeTitle}>
        Thông báo từ rạp
      </Text>

      <Text style={styles.noticeText}>
        {cinema.closureReason}
      </Text>

      <Text style={styles.noticeText}>
        Rạp tạm ngừng tiếp nhận yêu cầu đặt vé mới.
      </Text>
    </View>
  );
}

function CinemaFeedback({
  loading,
  error,
  reload,
}) {
  return (
    <View style={styles.card}>
      {loading ? (
        <>
          <ActivityIndicator color="#E50914" />
          <Text style={styles.muted}>
            Đang tải thông tin rạp...
          </Text>
        </>
      ) : (
        <>
          <Text style={styles.muted}>
            {error || 'Thông tin rạp chưa khả dụng.'}
          </Text>

          <TouchableOpacity
            style={styles.secondaryButton}
            onPress={reload}
          >
            <Text style={styles.linkText}>
              Thử lại
            </Text>
          </TouchableOpacity>
        </>
      )}
    </View>
  );
}

export function CinemaHomeCard({
  onOpen,
  refreshKey = 0,
}) {
  const {
    cinema,
    loading,
    error,
    reload,
  } = useCinemaInformation(refreshKey);

  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>
        Rạp chiếu phim
      </Text>

      {!cinema ? (
        <CinemaFeedback
          loading={loading}
          error={error}
          reload={reload}
        />
      ) : (
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={styles.iconBox}>
              <Text style={styles.buildingIcon}>
                🏛️
              </Text>
            </View>

            <View style={styles.flex}>
              <Text style={styles.cinemaName}>
                {cinema.name}
              </Text>

              <CinemaStatus
                cinema={cinema}
                loading={loading}
              />
            </View>
          </View>

          <View style={styles.divider} />

          <Text style={styles.address}>
            📍 {getAddress(cinema)}
          </Text>

          <CinemaDistance cinema={cinema} />

          <ClosureNotice
            cinema={cinema}
            loading={loading}
          />

          <TouchableOpacity
            style={styles.secondaryButton}
            activeOpacity={0.8}
            accessibilityRole="button"
            onPress={onOpen}
          >
            <Text style={styles.linkText}>
              Xem thông tin rạp
            </Text>

            <Text style={styles.arrow}>›</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

function DetailRow({ icon, label, value }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailIcon}>
        {icon}
      </Text>

      <View style={styles.flex}>
        <Text style={styles.label}>
          {label}
        </Text>

        <Text
          selectable
          style={styles.detailValue}
        >
          {value || 'Chưa cập nhật'}
        </Text>
      </View>
    </View>
  );
}

export function CinemaDetailScreen({ onBack }) {
  const {
    cinema,
    loading,
    error,
    reload,
  } = useCinemaInformation();

  const openingHours =
    cinema?.openingTime && cinema?.closingTime
      ? `${cinema.openingTime} - ${cinema.closingTime}`
      : '';

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar
        barStyle="light-content"
        backgroundColor="#0B0B0B"
      />

      <View style={styles.screenHeader}>
        <TouchableOpacity
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Quay lại trang chủ"
          style={styles.backButton}
        >
          <Text style={styles.backText}>‹</Text>
        </TouchableOpacity>

        <Text style={styles.screenTitle}>
          Thông tin rạp
        </Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.screenContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={reload}
            tintColor="#E50914"
            colors={['#E50914']}
          />
        }
      >
        {!cinema ? (
          <CinemaFeedback
            loading={loading}
            error={error}
            reload={reload}
          />
        ) : (
          <>
            <View style={styles.hero}>
              <View style={styles.heroIcon}>
                <Text style={styles.heroEmoji}>
                  🏛️
                </Text>
              </View>

              <Text style={styles.heroName}>
                {cinema.name}
              </Text>

              <CinemaStatus
                cinema={cinema}
                loading={loading}
              />
            </View>

            <CinemaDistance cinema={cinema} />

            <ClosureNotice
              cinema={cinema}
              loading={loading}
            />

            <View style={styles.card}>
              <DetailRow
                icon="📍"
                label="Địa chỉ"
                value={getAddress(cinema)}
              />

              <DetailRow
                icon="🕒"
                label="Giờ hoạt động"
                value={openingHours}
              />

              <DetailRow
                icon="☎️"
                label="Số điện thoại"
                value={cinema.phone}
              />

              <DetailRow
                icon="✉️"
                label="Email"
                value={cinema.email}
              />
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>
                Giới thiệu rạp
              </Text>

              <Text
                selectable
                style={styles.description}
              >
                {cinema.description ||
                  'Nội dung giới thiệu đang được cập nhật.'}
              </Text>
            </View>
          </>
        )}

        <TouchableOpacity
          style={styles.primaryButton}
          onPress={onBack}
          accessibilityRole="button"
        >
          <Text style={styles.primaryText}>
            Về trang chủ
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#0B0B0B',
  },
  flex: {
    flex: 1,
  },
  section: {
    marginTop: 22,
    marginBottom: 24,
    gap: 14,
  },
  sectionTitle: {
    color: '#FFFFFF',
    fontSize: 19,
    fontWeight: '700',
  },
  card: {
    backgroundColor: '#19191E',
    borderColor: '#303036',
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconBox: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: '#35191D',
    justifyContent: 'center',
    alignItems: 'center',
  },
  buildingIcon: {
    fontSize: 26,
  },
  cinemaName: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 6,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  muted: {
    color: '#A1A1AA',
    fontSize: 13,
    lineHeight: 20,
  },
  divider: {
    height: 1,
    backgroundColor: '#303036',
  },
  address: {
    color: '#D4D4D8',
    fontSize: 13,
    lineHeight: 21,
  },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#28282C',
    padding: 13,
    borderRadius: 10,
  },
  linkText: {
    color: '#FF646E',
    fontSize: 14,
    fontWeight: '600',
  },
  arrow: {
    color: '#FFFFFF',
    fontSize: 23,
  },
  notice: {
    backgroundColor: '#321B20',
    borderColor: '#673039',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 6,
  },
  noticeTitle: {
    color: '#FF8189',
    fontWeight: '700',
    fontSize: 14,
  },
  noticeText: {
    color: '#F0C7CB',
    fontSize: 13,
    lineHeight: 21,
  },
  screenHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#28282C',
    gap: 14,
  },
  backButton: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#242428',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: {
    color: '#FFFFFF',
    fontSize: 30,
  },
  screenTitle: {
    color: '#FFFFFF',
    fontSize: 21,
    fontWeight: '700',
  },
  screenContent: {
    padding: 18,
    paddingBottom: 40,
    gap: 16,
  },
  hero: {
    backgroundColor: '#291619',
    borderRadius: 20,
    padding: 26,
    alignItems: 'center',
    gap: 14,
    borderWidth: 1,
    borderColor: '#49252A',
  },
  heroIcon: {
    width: 76,
    height: 76,
    borderRadius: 24,
    backgroundColor: '#482127',
    justifyContent: 'center',
    alignItems: 'center',
  },
  heroEmoji: {
    fontSize: 38,
  },
  heroName: {
    color: '#FFFFFF',
    fontSize: 23,
    fontWeight: '800',
    textAlign: 'center',
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 8,
  },
  detailIcon: {
    width: 28,
    fontSize: 20,
  },
  label: {
    color: '#A1A1AA',
    fontSize: 12,
    marginBottom: 5,
  },
  detailValue: {
    color: '#FFFFFF',
    fontSize: 15,
    lineHeight: 23,
  },
  description: {
    color: '#D4D4D8',
    fontSize: 14,
    lineHeight: 24,
  },
  primaryButton: {
    backgroundColor: '#E50914',
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
  },
  primaryText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
