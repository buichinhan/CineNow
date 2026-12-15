import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  Image,
  ScrollView,
  TouchableOpacity,
  Modal,
  ActivityIndicator,
  Alert,
  StyleSheet,
} from 'react-native';

import { fetchConcessions, fetchPromotionBanners, fetchMovieDetail } from '../api';

const CATEGORIES = [
  { key: 'all', label: 'Tất cả' },
  { key: 'combo', label: 'Combo' },
  { key: 'popcorn', label: 'Bắp rang' },
  { key: 'drink', label: 'Nước uống' },
  { key: 'snack', label: 'Snack' },
];

export default function PromotionBanner({
  onOpenVouchers,
  onBrowseMovies,
  onSelectMovie,
  refreshKey = 0,
}) {
  const scrollRef = useRef(null);
  const indexRef = useRef(0);
  const draggingRef = useRef(false);
  const requestRef = useRef(0);
  const movieLoadingRef = useRef(false);
  const movieMountedRef = useRef(false);

  useEffect(() => {
    movieMountedRef.current = true;

    return () => {
      movieMountedRef.current = false;
    };
  }, []);

  const openBannerMovie = async (item) => {
    if (movieLoadingRef.current) return;

    if (!item.targetId || !onSelectMovie) {
      Alert.alert('CineNow', 'Phim kh\u00f4ng kh\u1ea3 d\u1ee5ng.');
      return;
    }

    movieLoadingRef.current = true;

    try {
      const movie = await fetchMovieDetail(item.targetId);

      if (!movie) {
        throw new Error('Movie unavailable');
      }

      if (movieMountedRef.current) {
        onSelectMovie(movie);
      }
    } catch (error) {
      if (movieMountedRef.current) {
        Alert.alert(
          'CineNow',
          'Kh\u00f4ng th\u1ec3 m\u1edf phim. Vui l\u00f2ng th\u1eed l\u1ea1i.'
        );
      }
    } finally {
      movieLoadingRef.current = false;
    }
  };

  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(0);
  const [visible, setVisible] = useState(false);
  const [products, setProducts] = useState([]);
  const [category, setCategory] = useState('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [promotions, setPromotions] = useState([]);

  useEffect(() => {
    let mounted = true;

    fetchPromotionBanners()
      .then(data => {
        if (mounted) {
          setPromotions(data);
          draggingRef.current = false;
          scrollRef.current?.scrollTo({
            x: 0,
            animated: false,
          });
          indexRef.current = 0;
          setIndex(0);
        }
      })
      .catch(err => {
        console.warn('Loi tai banner:', err.message);

        if (mounted) {
          setPromotions([]);
        }
      });

    return () => {
      mounted = false;
    };
  }, [refreshKey]);
  useEffect(() => {
    if (!width || visible || promotions.length < 2) return;

    const timer = setInterval(() => {
      if (draggingRef.current) return;

      const next =
        (indexRef.current + 1) % promotions.length;

      indexRef.current = next;
      setIndex(next);

      scrollRef.current?.scrollTo({
        x: next * width,
        animated: true,
      });
    }, 5000);

    return () => clearInterval(timer);
  }, [width, visible, promotions.length]);

  useEffect(() => {
    return () => {
      requestRef.current += 1;
    };
  }, []);

  const loadProducts = async () => {
    const request = ++requestRef.current;

    setLoading(true);
    setError('');
    setProducts([]);

    try {
      const data = await fetchConcessions('all');

      if (request !== requestRef.current) return;

      setProducts(
        Array.isArray(data)
          ? data.filter(item => item.isAvailable !== false)
          : []
      );
    } catch (err) {
      if (request === requestRef.current) {
        setError('Không thể tải menu bắp nước.');
      }
    } finally {
      if (request === requestRef.current) {
        setLoading(false);
      }
    }
  };

  const openMenu = () => {
    setCategory('all');
    setVisible(true);
    loadProducts();
  };

  const closeMenu = () => {
    requestRef.current += 1;
    setVisible(false);
  };

  const selectBanner = (next) => {
    indexRef.current = next;
    setIndex(next);

    scrollRef.current?.scrollTo({
      x: next * width,
      animated: true,
    });
  };

  const filteredProducts = products.filter(
    item => category === 'all' || item.category === category
  );

  if (promotions.length === 0) return null;

  return (
    <View style={styles.container}>
      <Text style={styles.heading}>
        Ưu đãi dành cho bạn
      </Text>

      <View
        style={styles.carousel}
        onLayout={event => {
          const nextWidth = event.nativeEvent.layout.width;

          if (nextWidth !== width) {
            indexRef.current = 0;
            setIndex(0);
            setWidth(nextWidth);
            scrollRef.current?.scrollTo({
              x: 0,
              animated: false,
            });
          }
        }}
      >
        {width > 0 && (
          <ScrollView
            ref={scrollRef}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            onScrollBeginDrag={() => {
              draggingRef.current = true;
            }}
            onScrollEndDrag={() => {
              draggingRef.current = false;
            }}
            onMomentumScrollBegin={() => {
              draggingRef.current = true;
            }}
            onMomentumScrollEnd={event => {
              draggingRef.current = false;

              const next = Math.max(
                0,
                Math.min(
                  promotions.length - 1,
                  Math.round(
                    event.nativeEvent.contentOffset.x / width
                  )
                )
              );

              indexRef.current = next;
              setIndex(next);
            }}
          >
            {promotions.map(item => (
              <TouchableOpacity
                key={item._id || item.id}
                activeOpacity={0.85}
                disabled={item.actionType === 'NONE'}
                style={[
                  styles.banner,
                  {
                    width,
                    backgroundColor: item.backgroundColor || '#49151E',
                  },
                ]}
                onPress={() => {
                  if (item.actionType === 'VOUCHER') {
                    onOpenVouchers?.();
                  } else if (item.actionType === 'CONCESSIONS') {
                    openMenu();
                  } else if (item.actionType === 'MOVIE') {
                    openBannerMovie(item);
                  }
                }}
              >
                <View style={styles.bannerContent}>
                  <Text style={styles.label}>
                    {item.actionType === 'VOUCHER' ? 'CINENOW REWARDS' : item.actionType === 'CONCESSIONS' ? 'CINENOW COMBO' : 'CINENOW'}
                  </Text>

                  <Text style={styles.title}>
                    {item.title}
                  </Text>

                  <Text style={styles.description}>
                    {item.description}
                  </Text>

                  <Text style={styles.action}>
                    {item.buttonText || 'Khám phá ngay'} ›
                  </Text>
                </View>

                <View style={styles.artwork}>
                  {typeof item.imageUrl === 'string' && item.imageUrl.trim() ? (
                    <Image
                      source={{ uri: item.imageUrl.trim() }}
                      style={{
                        position: 'absolute',
                        right: 0,
                        top: 0,
                        width: 130,
                        height: '100%',
                        opacity: 0.9,
                      }}
                      resizeMode="cover"
                    />
                  ) : (
                    <Text style={styles.bannerIcon}>
                      {item.actionType === 'VOUCHER' ? '🎟️' :
                       item.actionType === 'CONCESSIONS' ? '🍿' : '🎬'}
                    </Text>
                  )}
                </View>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}
      </View>

      <View style={styles.dots}>
        {promotions.map((item, i) => (
          <TouchableOpacity
            key={item._id || item.id}
            onPress={() => selectBanner(i)}
            accessibilityLabel={`Ưu đãi ${i + 1}`}
            style={[
              styles.dot,
              index === i && styles.activeDot,
            ]}
          />
        ))}
      </View>

      <Modal
        visible={visible}
        animationType="slide"
        transparent
        onRequestClose={closeMenu}
      >
        <View style={styles.backdrop}>
          <View style={styles.modal}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>
                  Menu bắp nước
                </Text>
                <Text style={styles.description}>
                  Khám phá menu CineNow
                </Text>
              </View>

              <TouchableOpacity
                style={styles.closeButton}
                onPress={closeMenu}
              >
                <Text style={styles.closeText}>✕</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.categoryBar}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
              >
                {CATEGORIES.map(item => (
                  <TouchableOpacity
                    key={item.key}
                    onPress={() => setCategory(item.key)}
                    style={[
                      styles.category,
                      category === item.key &&
                        styles.activeCategory,
                    ]}
                  >
                    <Text style={styles.categoryText}>
                      {item.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            <ScrollView
              style={styles.productList}
              showsVerticalScrollIndicator={false}
            >
              {loading ? (
                <ActivityIndicator
                  size="large"
                  color="#E50914"
                  style={{ marginVertical: 40 }}
                />
              ) : error ? (
                <TouchableOpacity onPress={loadProducts}>
                  <Text style={styles.message}>
                    {error} Nhấn để thử lại.
                  </Text>
                </TouchableOpacity>
              ) : filteredProducts.length === 0 ? (
                <Text style={styles.message}>
                  Chưa có sản phẩm.
                </Text>
              ) : (
                filteredProducts.map(item => (
                  <View
                    key={item._id || item.id}
                    style={styles.product}
                  >
                    <View style={styles.imageBox}>
                      <Text style={{ fontSize: 30 }}>
                        🍿
                      </Text>

                      {typeof item.image === 'string' && !!item.image.trim() && (
                        <Image
                          source={{ uri: item.image.trim() }}
                          style={styles.productImage}
                          resizeMode="cover"
                        />
                      )}
                    </View>

                    <View style={styles.productInfo}>
                      <Text style={styles.productName}>
                        {item.name}
                      </Text>

                      <Text style={styles.productDescription}>
                        {item.description}
                      </Text>

                      <Text style={styles.price}>
                        {item.price != null &&
                        Number.isFinite(Number(item.price))
                          ? Number(item.price)
                              .toLocaleString('vi-VN') + ' đ'
                          : 'Xem giá khi đặt vé'}
                      </Text>
                    </View>
                  </View>
                ))
              )}
            </ScrollView>

            <Text style={styles.notice}>
              Bạn có thể chọn bắp nước trong quá trình đặt vé.
            </Text>

            <TouchableOpacity
              style={styles.bookingButton}
              onPress={() => {
                closeMenu();
                onBrowseMovies?.();
              }}
            >
              <Text style={styles.bookingText}>
                ĐẶT VÉ NGAY
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginTop: 20,
    marginBottom: 24,
  },
  heading: {
    color: '#FFFFFF',
    fontSize: 19,
    fontWeight: 'bold',
    marginBottom: 14,
  },
  carousel: {
    borderRadius: 18,
    overflow: 'hidden',
    minHeight: 156,
  },
  banner: {
    minHeight: 156,
    padding: 18,
    flexDirection: 'row',
    alignItems: 'center',
  },
  bannerContent: {
    flex: 1,
  },
  label: {
    color: '#FBBF24',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 23,
    fontWeight: '900',
    marginVertical: 7,
  },
  description: {
    color: '#D4D4D8',
    fontSize: 12,
    lineHeight: 18,
  },
  action: {
    color: '#FBBF24',
    fontWeight: '700',
    fontSize: 13,
    marginTop: 14,
  },
  artwork: {
    width: 92,
    height: 110,
    justifyContent: 'center',
    alignItems: 'center',
  },
  bannerIcon: {
    fontSize: 66,
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
    marginTop: 12,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#52525B',
  },
  activeDot: {
    width: 24,
    backgroundColor: '#E50914',
  },
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.7)',
  },
  modal: {
    height: '82%',
    backgroundColor: '#18181B',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    padding: 18,
    paddingBottom: 34,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 18,
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 23,
    fontWeight: 'bold',
    marginBottom: 5,
  },
  closeButton: {
    width: 38,
    height: 38,
    backgroundColor: '#27272A',
    borderRadius: 19,
    justifyContent: 'center',
    alignItems: 'center',
  },
  closeText: {
    color: '#FFFFFF',
    fontSize: 19,
  },
  categoryBar: {
    marginBottom: 16,
  },
  category: {
    backgroundColor: '#27272A',
    paddingHorizontal: 15,
    paddingVertical: 10,
    borderRadius: 12,
    marginRight: 8,
  },
  activeCategory: {
    backgroundColor: '#E50914',
  },
  categoryText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  productList: {
    flex: 1,
  },
  product: {
    flexDirection: 'row',
    padding: 10,
    marginBottom: 10,
    borderRadius: 14,
    backgroundColor: '#222225',
  },
  imageBox: {
    width: 88,
    height: 100,
    backgroundColor: '#353538',
    borderRadius: 10,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  productImage: {
    position: 'absolute',
    width: '100%',
    height: '100%',
  },
  productInfo: {
    flex: 1,
    marginLeft: 12,
  },
  productName: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  productDescription: {
    color: '#A1A1AA',
    fontSize: 12,
    lineHeight: 17,
    marginVertical: 6,
  },
  price: {
    color: '#FBBF24',
    fontSize: 16,
    fontWeight: '800',
  },
  message: {
    color: '#A1A1AA',
    textAlign: 'center',
    paddingVertical: 30,
  },
  notice: {
    color: '#A1A1AA',
    fontSize: 12,
    textAlign: 'center',
    marginVertical: 12,
  },
  bookingButton: {
    backgroundColor: '#E50914',
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
  },
  bookingText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
});