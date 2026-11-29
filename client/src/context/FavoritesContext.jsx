import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { favoritesApi } from '../api/favorites.js';
import { useAuth } from './AuthContext.jsx';
import { useToast } from './ToastContext.jsx';

const FavoritesContext = createContext(null);

function favKey(resourceType, resourceId) {
  return `${String(resourceType).toUpperCase()}:${resourceId}`;
}

export function FavoritesProvider({ children }) {
  const { isAuthenticated, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [optimisticMap, setOptimisticMap] = useState(() => new Map());

  const { data: favData } = useQuery({
    queryKey: ['favorites', 'all'],
    queryFn: () => favoritesApi.listFavorites({ limit: 50 }),
    enabled: isAuthenticated,
    staleTime: 30_000,
  });

  // Reset optimistic overrides on sign-out
  useEffect(() => {
    if (!isAuthenticated) {
      setOptimisticMap(new Map());
    }
  }, [isAuthenticated]);

  const serverFavKeys = new Set(
    (favData?.favorites || []).map((f) => favKey(f.resource_type, f.resource_id)),
  );

  const isFavorite = useCallback(
    (resourceType, resourceId, serverHint = false) => {
      if (!isAuthenticated) return false;
      const key = favKey(resourceType, resourceId);
      if (optimisticMap.has(key)) {
        return optimisticMap.get(key);
      }
      if (favData) {
        return serverFavKeys.has(key);
      }
      return Boolean(serverHint);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isAuthenticated, optimisticMap, favData],
  );

  const applyFavoriteMutation = useCallback(
    async (resourceType, resourceId, nextState, label = '') => {
      const normalizedType = String(resourceType).toUpperCase();
      const key = favKey(normalizedType, resourceId);

      // Optimistic UI update immediately
      setOptimisticMap((prev) => {
        const next = new Map(prev);
        next.set(key, nextState);
        return next;
      });

      try {
        if (nextState) {
          await favoritesApi.addFavorite({
            resource_type: normalizedType,
            resource_id: resourceId,
          });
          showToast(label ? `Saved "${label}" to favourites` : 'Saved to favourites', {
            variant: 'success',
          });
        } else {
          await favoritesApi.removeFavorite({
            resource_type: normalizedType,
            resource_id: resourceId,
          });
          showToast(label ? `Removed "${label}" from favourites` : 'Removed from favourites', {
            variant: 'info',
          });
        }
        queryClient.invalidateQueries({ queryKey: ['favorites'] });
        queryClient.invalidateQueries({ queryKey: ['discover', 'home'] });
      } catch (err) {
        // Roll back optimistic state on error
        setOptimisticMap((prev) => {
          const next = new Map(prev);
          next.delete(key);
          return next;
        });
        showToast(err?.message || 'Could not update favourite. Please try again.', {
          variant: 'error',
        });
      }
    },
    [queryClient, showToast],
  );

  const toggleFavorite = useCallback(
    (resourceType, resourceId, { currentHint = false, label = '' } = {}) => {
      if (!isAuthenticated) {
        openAuthModal({
          mode: 'login',
          message: 'Log in to save favourites to your Nestly account.',
          pendingAction: () => applyFavoriteMutation(resourceType, resourceId, true, label),
        });
        return;
      }
      const currentlyFav = isFavorite(resourceType, resourceId, currentHint);
      applyFavoriteMutation(resourceType, resourceId, !currentlyFav, label);
    },
    [isAuthenticated, openAuthModal, isFavorite, applyFavoriteMutation],
  );

  return (
    <FavoritesContext.Provider
      value={{
        favorites: favData?.favorites || [],
        isFavorite,
        toggleFavorite,
      }}
    >
      {children}
    </FavoritesContext.Provider>
  );
}

export function useFavorites() {
  const ctx = useContext(FavoritesContext);
  if (!ctx) {
    return {
      favorites: [],
      isFavorite: () => false,
      toggleFavorite: () => {},
    };
  }
  return ctx;
}
