import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Image,
  TextInput,
  StatusBar,
  Modal,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { fetchHomeData } from './api';
import PromotionBanner from './components/PromotionBanner';
import { CinemaHomeCard } from './components/CinemaInformation';

export default function HomeScreen({
  user,
  onSelectMovie,
  onQuickBooking,
  onLogout,
  onOpenCinema,
  onOpenVouchers,
  onBrowseMovies,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [cinemaRefreshKey, setCinemaRefreshKey] = useState(0);

  const [showAccountModal, setShowAccountModal] = useState(false);

  // Dynamic server data states
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [homeData, setHomeData] = useState({
    featuredMovie: null,
    nowShowing: [],
    upcoming: [],
    nearbyCinemas: [],
  });

  const displayName = user?.fullName || 'Nguyễn An';

  const loadData = async () => {
    try {
      setError(null);
      const data = await fetchHomeData();
      if (data) {
        setHomeData(data);
      }
    } catch (err) {
      console.warn('Không thể tải từ API server, dùng dữ liệu khởi tạo dự phòng:', err.message);
      setError('Đang kết nối lại server...');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const onRefresh = () => {
    setRefreshing(true);
    setCinemaRefreshKey(previous => previous + 1);
    loadData();
  };


  const bannerRef = useRef(null);
  const bannerIndexRef = useRef(0);
  const draggingRef = useRef(false);

  const [bannerIndex, setBannerIndex] = useState(0);
  const [bannerWidth, setBannerWidth] = useState(0);

  // Lay 5 phim dang chieu moi nhat
  const featuredMovies = useMemo(() => {
    return [...(homeData.nowShowing || [])]
      .filter((movie) =>
        ['NOW_SHOWING', 'now_showing'].includes(movie.status)
      )
      .sort((a, b) => {
        const dateA = new Date(a.createdAt || 0).getTime();
        const dateB = new Date(b.createdAt || 0).getTime();

        return dateB - dateA ||
          String(b._id).localeCompare(String(a._id));
      })
      .slice(0, 5);
  }, [homeData.nowShowing]);

  // Reset banner khi du lieu thay doi
  useEffect(() => {
    bannerIndexRef.current = 0;
    setBannerIndex(0);

    bannerRef.current?.scrollTo({
      x: 0,
      animated: false,
    });
  }, [featuredMovies, bannerWidth]);

  // Tu dong chuyen phim sau 3 giay
  useEffect(() => {
    if (
      loading ||
      featuredMovies.length < 2 ||
      !bannerWidth
    ) {
      return;
    }

    const timer = setInterval(() => {
      if (draggingRef.current) return;

      const next =
        (bannerIndexRef.current + 1) %
        featuredMovies.length;

      bannerIndexRef.current = next;
      setBannerIndex(next);

      bannerRef.current?.scrollTo({
        x: next * bannerWidth,
        animated: true,
      });
    }, 3000);

    return () => clearInterval(timer);
  }, [featuredMovies, bannerWidth, loading]);

  // Chuyen banner khi nhan vao cham chi bao
  const selectBanner = (index) => {
    bannerIndexRef.current = index;
    setBannerIndex(index);

    bannerRef.current?.scrollTo({
      x: index * bannerWidth,
      animated: true,
    });
  };

  const updateBannerIndex = (event) => {
    if (!bannerWidth) return;

    const index = Math.max(
      0,
      Math.min(
        featuredMovies.length - 1,
        Math.round(
          event.nativeEvent.contentOffset.x / bannerWidth
        )
      )
    );

    bannerIndexRef.current = index;
    setBannerIndex(index);
  };

  // Lọc phim theo tìm kiếm
  const filteredNowShowing = (homeData.nowShowing || []).filter((m) =>
    searchQuery
      ? m.title.toLowerCase().includes(searchQuery.toLowerCase())
      : true
  );

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#0B0B0B" />

      {/* Main Scrollable Content */}
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#E50914"
            colors={['#E50914']}
          />
        }
      >
        {/* Header Section */}
        <View style={styles.header}>
          <View>
            <Text style={styles.greetingText}>Chào buổi tối,</Text>
            <Text style={styles.userName}>{displayName} 👋</Text>
          </View>

          <TouchableOpacity
            style={styles.avatarButton}
            activeOpacity={0.8}
            onPress={() => setShowAccountModal(true)}
          >
            <View style={styles.avatarCircle}>
              <Text style={styles.avatarText}>
                {displayName.charAt(0).toUpperCase()}
              </Text>
            </View>
          </TouchableOpacity>
        </View>

        {/* Search Bar */}
        <View style={styles.searchContainer}>
          <Text style={styles.searchIcon}>🔍</Text>
          <TextInput
            style={styles.searchInput}
            placeholder="Tìm phim, rạp chiếu..."
            placeholderTextColor="#71717A"
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
          <TouchableOpacity style={styles.filterButton} activeOpacity={0.7}>
            <Text style={styles.filterIcon}>⚙️</Text>
          </TouchableOpacity>
        </View>

        {loading ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color="#E50914" />
            <Text style={styles.loadingText}>Đang tải dữ liệu từ máy chủ...</Text>
          </View>
        ) : (
          <>
            {/* Featured Hero Banner */}
            {featuredMovies.length > 0 && (
              <View
                style={{ marginBottom: 26 }}
                onLayout={(event) =>
                  setBannerWidth(event.nativeEvent.layout.width)
                }
              >
                {bannerWidth > 0 && (
                  <ScrollView
                    ref={bannerRef}
                    horizontal
                    pagingEnabled
                    showsHorizontalScrollIndicator={false}
                    scrollEventThrottle={16}
                    onScrollBeginDrag={() => {
                      draggingRef.current = true;
                    }}
                    onScrollEndDrag={(event) => {
                      updateBannerIndex(event);
                      draggingRef.current = false;
                    }}
                    onMomentumScrollBegin={() => {
                      draggingRef.current = true;
                    }}
                    onMomentumScrollEnd={(event) => {
                      updateBannerIndex(event);
                      draggingRef.current = false;
                    }}
                  >
                    {featuredMovies.map((featuredMovie) => (
              <TouchableOpacity
                key={featuredMovie._id || featuredMovie.id || featuredMovie.slug}
                 style={[
                   styles.featuredCard,
                   {
                     width: bannerWidth,
                     marginBottom: 0,
                   },
                 ]}
                activeOpacity={0.92}
                onPress={() => onSelectMovie(featuredMovie)}
              >
                <Image
                  source={
                     featuredMovie.bannerUrl || featuredMovie.posterUrl
                       ? {
                           uri: featuredMovie.bannerUrl ||
                             featuredMovie.posterUrl,
                         }
                       : undefined
                   }
                  style={styles.featuredImage}
                  resizeMode="cover"
                />

                <View style={styles.featuredOverlay} />

                {/* Badges on Top */}
                <View style={styles.featuredBadgesRow}>
                  <View style={styles.featuredBadgeRed}>
                    <Text style={styles.featuredBadgeRedText}>
                      {featuredMovie.badge || 'Nổi bật'}
                    </Text>
                  </View>
                  <View style={styles.featuredBadgeDark}>
                    <Text style={styles.featuredBadgeDarkText}>
                      {featuredMovie.ageRating || '16+'}
                    </Text>
                  </View>
                </View>

                {/* Featured Info Bottom */}
                <View style={styles.featuredContent}>
                  <Text style={styles.featuredTitle}>
                    {featuredMovie.title.toUpperCase()}
                  </Text>
                  <Text style={styles.featuredMeta}>
                    {featuredMovie.genres?.[0] || ''} •{' '}
                    {featuredMovie.duration} •{' '}
                    <Text style={styles.starText}>⭐ {featuredMovie.rating}</Text>
                  </Text>

                  <TouchableOpacity
                    style={styles.bookNowButton}
                    activeOpacity={0.85}
                    onPress={() =>
                      onQuickBooking
                        ? onQuickBooking(featuredMovie)
                        : onSelectMovie(featuredMovie)
                    }
                  >
                    <Text style={styles.ticketIcon}>🎟️</Text>
                    <Text style={styles.bookNowButtonText}>Đặt vé</Text>
                  </TouchableOpacity>
                </View>
              </TouchableOpacity>
                    ))}
                  </ScrollView>
                )}

                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'center',
                    alignItems: 'center',
                    gap: 8,
                    marginTop: 14,
                  }}
                >
                  {featuredMovies.map((movie, index) => (
                    <TouchableOpacity
                      key={movie._id || movie.id || movie.slug}
                      onPress={() => selectBanner(index)}
                      accessibilityLabel={`Banner ${index + 1}`}
                      style={{
                        width: bannerIndex === index ? 24 : 8,
                        height: 8,
                        borderRadius: 4,
                        backgroundColor:
                          bannerIndex === index
                            ? '#E50914'
                            : '#52525B',
                      }}
                    />
                  ))}
                </View>
              </View>
            )}



            {/* Top 5 phim bán chạy trong 7 ngày */}
            {!searchQuery.trim() &&
              (homeData.topSellingMovies || []).length > 0 && (
              <View style={styles.topSection}>

                <Text style={styles.sectionTitle}>
                  Top phim bán chạy
                </Text>

                <Text style={styles.topCaption}>
                  7 ngày gần nhất • Theo số vé đã bán
                </Text>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                >
                  {homeData.topSellingMovies.map((movie, index) => (
                    <TouchableOpacity
                      key={movie._id}
                      style={styles.topCard}
                      activeOpacity={0.75}
                      onPress={() => onSelectMovie(movie)}
                    >
                      <View style={styles.topArtwork}>

                        <Text style={styles.topRank}>
                          {String(index + 1).padStart(2, '0')}
                        </Text>

                        <View style={styles.topPosterBox}>

                          <Text style={styles.topFallback}>
                            CineNow
                          </Text>

                          {!!(movie.posterUrl || movie.poster) && (
                            <Image
                              source={{
                                uri: movie.posterUrl || movie.poster
                              }}
                              style={styles.topPoster}
                              resizeMode="cover"
                            />
                          )}

                        </View>
                      </View>

                      <Text
                        style={styles.topTitle}
                        numberOfLines={2}
                      >
                        {movie.title}
                      </Text>

                      <Text style={styles.topCaption}>
                        {movie.ticketsSold} vé
                      </Text>

                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            )}

            {/* Section: Phim đang chiếu */}
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Phim đang chiếu</Text>
              <TouchableOpacity activeOpacity={0.7}>
                <Text style={styles.viewAllText}>Xem tất cả</Text>
              </TouchableOpacity>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.movieCardsRow}
            >
              {filteredNowShowing.map((movie) => (
                <TouchableOpacity
                  key={movie._id || movie.slug || movie.id}
                  style={styles.movieCard}
                  activeOpacity={0.85}
                  onPress={() => onSelectMovie(movie)}
                >
                  <View style={styles.posterContainer}>
                    <Image
                      source={typeof movie.posterUrl === 'string' && movie.posterUrl.trim() ? { uri: movie.posterUrl.trim() } : undefined}
                      style={styles.moviePoster}
                      resizeMode="cover"
                    />
                    <View style={styles.ratingBadge}>
                      <Text style={styles.ratingText}>⭐ {movie.rating}</Text>
                    </View>
                  </View>

                  <Text style={styles.movieCardTitle} numberOfLines={1}>
                    {movie.title}
                  </Text>
                  <Text style={styles.movieCardSubtitle} numberOfLines={1}>
                    {movie.genre?.split('•')[0]?.trim()} • {movie.duration}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>


            {/* Section: Phim sắp chiếu */}
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Phim sắp chiếu</Text>
              <TouchableOpacity activeOpacity={0.7}>
                <Text style={styles.viewAllText}>Xem lịch</Text>
              </TouchableOpacity>
            </View>

            {(homeData.upcoming || []).map((movie) => (
              <View
                key={movie._id || movie.slug || movie.id}
                style={styles.upcomingCard}
              >
                <Image
                  source={typeof movie.posterUrl === 'string' && movie.posterUrl.trim() ? { uri: movie.posterUrl.trim() } : undefined}
                  style={styles.upcomingPoster}
                  resizeMode="cover"
                />
                <View style={styles.upcomingInfo}>
                  <View style={styles.upcomingDateBadge}>
                    <Text style={styles.upcomingDateText}>
                      {movie.releaseDate}
                    </Text>
                  </View>
                  <Text style={styles.upcomingTitle}>{movie.title}</Text>
                  <Text style={styles.upcomingSubtitle}>
                    {movie.genre} • {movie.duration}
                  </Text>
                  <TouchableOpacity activeOpacity={0.7}>
                    <Text style={styles.remindText}>Nhắc tôi khi mở bán</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}



            {/* Section: Promotional banners */}
            {!searchQuery.trim() && (
              <PromotionBanner
                onOpenVouchers={onOpenVouchers}
                onSelectMovie={onSelectMovie}
                refreshKey={cinemaRefreshKey}
                onBrowseMovies={onBrowseMovies}
              />
            )}
            <CinemaHomeCard
              onOpen={onOpenCinema}
              refreshKey={cinemaRefreshKey}
            />
          </>
        )}

        <View style={{ height: 100 }} />
      </ScrollView>

      {/* Modal Profile / Logout */}
      <Modal
        visible={showAccountModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowAccountModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalAvatar}>
              <Text style={styles.modalAvatarText}>
                {displayName.charAt(0).toUpperCase()}
              </Text>
            </View>
            <Text style={styles.modalName}>{displayName}</Text>
            <Text style={styles.modalEmail}>
              {user?.email || 'user@cinenow.vn'}
            </Text>

            <View style={styles.modalDivider} />

            <TouchableOpacity
              style={styles.modalLogoutButton}
              activeOpacity={0.8}
              onPress={() => {
                setShowAccountModal(false);
                if (onLogout) onLogout();
              }}
            >
              <Text style={styles.modalLogoutText}>Đăng xuất</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.modalCloseButton}
              activeOpacity={0.8}
              onPress={() => setShowAccountModal(false)}
            >
              <Text style={styles.modalCloseText}>Đóng</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  topSection: {
    marginTop: 24,
    marginBottom: 24,
  },
  topCaption: {
    color: '#A1A1AA',
    fontSize: 12,
    marginTop: 5,
    marginBottom: 8,
  },
  topCard: {
    width: 178,
    marginRight: 14,
  },
  topArtwork: {
    height: 180,
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  topRank: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 65,
    textAlign: 'center',
    textAlignVertical: 'center',
    fontSize: 48,
    lineHeight: 180,
    fontWeight: '900',
    color: '#E50914',
    zIndex: 2,
  },
  topPosterBox: {
    marginLeft: 65,
    width: 113,
    height: 170,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#242424',
    justifyContent: 'center',
    alignItems: 'center',
  },
  topPoster: {
    position: 'absolute',
    width: '100%',
    height: '100%',
  },
  topFallback: {
    color: '#AAAAAA',
    fontWeight: '700',
  },
  topTitle: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
    marginTop: 8,
  },

  container: {
    flex: 1,
    backgroundColor: '#0B0B0B',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 50,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  greetingText: {
    color: '#A1A1AA',
    fontSize: 14,
    fontWeight: '400',
  },
  userName: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: 'bold',
    marginTop: 2,
  },
  avatarButton: {
    padding: 2,
  },
  avatarCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#E50914',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: 'bold',
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181B',
    borderRadius: 14,
    paddingHorizontal: 16,
    height: 50,
    marginBottom: 22,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  searchIcon: {
    fontSize: 16,
    marginRight: 10,
  },
  searchInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 15,
  },
  filterButton: {
    padding: 6,
  },
  filterIcon: {
    fontSize: 16,
  },
  loadingContainer: {
    paddingVertical: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    color: '#A1A1AA',
    marginTop: 12,
    fontSize: 14,
  },
  featuredCard: {
    height: 380,
    borderRadius: 24,
    overflow: 'hidden',
    position: 'relative',
    marginBottom: 26,
    backgroundColor: '#1C1917',
  },
  featuredImage: {
    width: '100%',
    height: '100%',
    position: 'absolute',
  },
  featuredOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  featuredBadgesRow: {
    position: 'absolute',
    top: 16,
    left: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  featuredBadgeRed: {
    backgroundColor: '#E50914',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
  },
  featuredBadgeRedText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: 'bold',
  },
  featuredBadgeDark: {
    backgroundColor: 'rgba(0,0,0,0.65)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  featuredBadgeDarkText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  featuredContent: {
    position: 'absolute',
    bottom: 20,
    left: 18,
    right: 18,
  },
  featuredTitle: {
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '900',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  featuredMeta: {
    color: '#D4D4D8',
    fontSize: 13,
    marginBottom: 16,
  },
  starText: {
    color: '#FACC15',
    fontWeight: 'bold',
  },
  bookNowButton: {
    backgroundColor: '#E50914',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    paddingHorizontal: 20,
    borderRadius: 14,
    alignSelf: 'flex-start',
  },
  ticketIcon: {
    fontSize: 16,
    marginRight: 8,
  },
  bookNowButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  sectionTitle: {
    color: '#FFFFFF',
    fontSize: 19,
    fontWeight: 'bold',
  },
  viewAllText: {
    color: '#E50914',
    fontSize: 13,
    fontWeight: '600',
  },
  movieCardsRow: {
    gap: 16,
    paddingBottom: 24,
  },
  movieCard: {
    width: 170,
  },
  posterContainer: {
    width: 170,
    height: 240,
    borderRadius: 16,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: '#27272A',
    marginBottom: 10,
  },
  moviePoster: {
    width: '100%',
    height: '100%',
  },
  ratingBadge: {
    position: 'absolute',
    top: 10,
    right: 10,
    backgroundColor: 'rgba(0,0,0,0.7)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
  },
  ratingText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: 'bold',
  },
  movieCardTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 4,
  },
  movieCardSubtitle: {
    color: '#A1A1AA',
    fontSize: 12,
  },
  upcomingCard: {
    flexDirection: 'row',
    backgroundColor: '#18181B',
    borderRadius: 16,
    padding: 12,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  upcomingPoster: {
    width: 80,
    height: 90,
    borderRadius: 12,
    marginRight: 14,
  },
  upcomingInfo: {
    flex: 1,
    justifyContent: 'center',
  },
  upcomingDateBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#27272A',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    marginBottom: 6,
  },
  upcomingDateText: {
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '600',
  },
  upcomingTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 4,
  },
  upcomingSubtitle: {
    color: '#A1A1AA',
    fontSize: 12,
    marginBottom: 6,
  },
  remindText: {
    color: '#E50914',
    fontSize: 13,
    fontWeight: '600',
  },
  cinemaCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181B',
    borderRadius: 16,
    padding: 16,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  cinemaIconBox: {
    width: 46,
    height: 46,
    borderRadius: 12,
    backgroundColor: '#E50914',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  cinemaBuildingIcon: {
    fontSize: 20,
  },
  cinemaInfo: {
    flex: 1,
  },
  cinemaName: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
    marginBottom: 4,
  },
  cinemaAddress: {
    color: '#A1A1AA',
    fontSize: 12,
  },
  navigateArrow: {
    color: '#E50914',
    fontSize: 18,
    marginLeft: 8,
  },
  bottomNav: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 75,
    backgroundColor: '#121214',
    borderTopWidth: 1,
    borderTopColor: '#222226',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingBottom: 10,
  },
  navItem: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  navIcon: {
    fontSize: 19,
    marginBottom: 3,
    opacity: 0.6,
  },
  navIconActive: {
    opacity: 1,
  },
  navLabel: {
    color: '#71717A',
    fontSize: 11,
    fontWeight: '500',
  },
  navLabelActive: {
    color: '#E50914',
    fontWeight: 'bold',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    backgroundColor: '#18181B',
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#27272A',
  },
  modalAvatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#E50914',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  modalAvatarText: {
    color: '#FFFFFF',
    fontSize: 26,
    fontWeight: 'bold',
  },
  modalName: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: 'bold',
    marginBottom: 4,
  },
  modalEmail: {
    color: '#A1A1AA',
    fontSize: 14,
    marginBottom: 20,
  },
  modalDivider: {
    width: '100%',
    height: 1,
    backgroundColor: '#27272A',
    marginBottom: 20,
  },
  modalLogoutButton: {
    width: '100%',
    height: 48,
    backgroundColor: '#E50914',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  modalLogoutText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
  },
  modalCloseButton: {
    width: '100%',
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#27272A',
  },
  modalCloseText: {
    color: '#A1A1AA',
    fontSize: 14,
    fontWeight: '600',
  },
});
