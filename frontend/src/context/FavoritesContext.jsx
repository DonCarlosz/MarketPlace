import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import API from '../services/api';
import { useAuth } from './AuthContext';
import { readFavoritesSnapshot, saveFavoritesSnapshot, clearFavoritesSnapshot } from '../utils/routeCache';

const FavoritesContext = createContext();

export const FavoritesProvider = ({ children }) => {
  const { user, openAuthModal } = useAuth();
  const [favoriteIds, setFavoriteIds] = useState(new Set());
  const userId = (user?._id || user?.id)?.toString() || null;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  // Paint the saved wishlist synchronously on reload, then refresh silently
  const [favoriteListings, setFavoriteListings] = useState(() => readFavoritesSnapshot(userId) || []);
  const favoriteListingsRef = useRef(favoriteListings);
  favoriteListingsRef.current = favoriteListings;
  const favoriteIdsRef = useRef(favoriteIds);
  favoriteIdsRef.current = favoriteIds;
  const [loading, setLoading] = useState(false);
  const fetchedForUserRef = useRef(null);
  const inFlightTogglesRef = useRef(0);

  // Different account on this device: swap to that account's saved wishlist snapshot
  const snapshotUserRef = useRef(userId);
  useEffect(() => {
    if (snapshotUserRef.current === userId) return;
    snapshotUserRef.current = userId;
    if (userId) setFavoriteListings(readFavoritesSnapshot(userId) || []);
  }, [userId]);

  useEffect(() => {
    if (user && Array.isArray(user.favorites)) {
      setFavoriteIds(new Set(user.favorites.map((f) => String(typeof f === 'string' ? f : f._id || f.id))));
    } else if (!user) {
      setFavoriteIds(new Set());
      setFavoriteListings([]);
      fetchedForUserRef.current = null;
      inFlightTogglesRef.current = 0;
      clearFavoritesSnapshot();
    }
  }, [user]);

  const fetchFavorites = useCallback(async ({ forceFresh = false } = {}) => {
    const capturedUserId = userIdRef.current;
    if (!capturedUserId) return;
    // Only show skeleton on first load for this user; revisit & pull-to-refresh update cleanly in place
    if (!forceFresh && fetchedForUserRef.current !== capturedUserId && favoriteListingsRef.current.length === 0) {
      setLoading(true);
    }
    try {
      const res = await API.get(
        '/listings/user/favorites',
        forceFresh ? { params: { _t: Date.now() }, skipDedupe: true } : {}
      );
      if (userIdRef.current !== capturedUserId) return;
      if (res.data?.success) {
        const items = res.data.listings || [];
        setFavoriteListings(items);
        setFavoriteIds(new Set(items.map((item) => String(item._id))));
        saveFavoritesSnapshot(capturedUserId, items);
        fetchedForUserRef.current = capturedUserId;
      }
    } catch (err) {
      console.error('Failed to fetch favorite listings:', err);
      if (forceFresh) throw err;
    } finally {
      if (userIdRef.current === capturedUserId) {
        setLoading(false);
      }
    }
  }, []);

  const isFavorite = useCallback(
    (listingId) => {
      if (!listingId) return false;
      return favoriteIds.has(listingId.toString());
    },
    [favoriteIds]
  );

  const toggleFavorite = useCallback(
    async (listingId) => {
      const capturedUserId = userIdRef.current;
      if (!capturedUserId) {
        openAuthModal('login');
        return false;
      }

      if (!listingId) return false;
      const strId = listingId.toString();
      const wasFav = favoriteIdsRef.current.has(strId);
      const removedItem = wasFav
        ? favoriteListingsRef.current.find((item) => String(item._id) === strId) || null
        : null;

      // Optimistic update
      setFavoriteIds((prev) => {
        const next = new Set(prev);
        if (wasFav) next.delete(strId);
        else next.add(strId);
        return next;
      });

      if (wasFav) {
        setFavoriteListings((prev) => {
          const next = prev.filter((item) => String(item._id) !== strId);
          saveFavoritesSnapshot(capturedUserId, next);
          return next;
        });
      }

      inFlightTogglesRef.current += 1;
      try {
        // Send the desired state so double taps and retries are idempotent on the server
        const res = await API.post(`/listings/${strId}/favorite`, { favorite: !wasFav });
        inFlightTogglesRef.current = Math.max(0, inFlightTogglesRef.current - 1);
        if (userIdRef.current !== capturedUserId) return !wasFav;
        if (res.data?.success && Array.isArray(res.data.favorites) && inFlightTogglesRef.current === 0) {
          setFavoriteIds(new Set(res.data.favorites.map((f) => f.toString())));
        }
        return !wasFav;
      } catch (err) {
        inFlightTogglesRef.current = Math.max(0, inFlightTogglesRef.current - 1);
        console.error('Failed to toggle favorite:', err);
        if (userIdRef.current !== capturedUserId) return wasFav;
        setFavoriteIds((prev) => {
          const rollback = new Set(prev);
          if (wasFav) rollback.add(strId);
          else rollback.delete(strId);
          return rollback;
        });
        if (wasFav && removedItem) {
          setFavoriteListings((prev) => {
            if (prev.some((item) => String(item._id) === strId)) return prev;
            const restored = [removedItem, ...prev];
            saveFavoritesSnapshot(capturedUserId, restored);
            return restored;
          });
        }
        return wasFav;
      }
    },
    [openAuthModal]
  );

  const value = useMemo(
    () => ({
      favoriteIds,
      favoriteListings,
      isFavorite,
      toggleFavorite,
      fetchFavorites,
      loading,
      count: favoriteIds.size,
    }),
    [favoriteIds, favoriteListings, isFavorite, toggleFavorite, fetchFavorites, loading]
  );

  return <FavoritesContext.Provider value={value}>{children}</FavoritesContext.Provider>;
};

export const useFavorites = () => useContext(FavoritesContext);
