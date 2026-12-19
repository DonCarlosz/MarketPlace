import React, { createContext, useContext, useState, useEffect, useMemo } from 'react';

const ModeContext = createContext();

export const ModeProvider = ({ children }) => {
  // Modes: 'second-hand', 'new', 'service'
  const [mode, setMode] = useState(() => {
    try {
      const saved = localStorage.getItem('obuy_mode') || localStorage.getItem('marketplace_mode');
      return ['second-hand', 'new', 'service'].includes(saved) ? saved : 'second-hand';
    } catch {
      return 'second-hand';
    }
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  // Market distance filter: 'all' means Anywhere. distanceAnchor is an explicit point the
  // radius is measured from ({ type: 'gps' | 'point', coordinates: [lng, lat], label }).
  // With no explicit anchor the selected State / LGA is used.
  const [radiusKm, setRadiusKm] = useState('all');
  const [distanceAnchor, setDistanceAnchor] = useState(null);
  const [userLocation, setUserLocation] = useState({
    city: 'All Locations',
    coordinates: null,
  });

  useEffect(() => {
    try {
      localStorage.setItem('obuy_mode', mode);
    } catch {
      // Ignore private mode / quota errors
    }
  }, [mode]);

  const value = useMemo(
    () => ({
      mode,
      setMode,
      searchQuery,
      setSearchQuery,
      selectedCategory,
      setSelectedCategory,
      radiusKm,
      setRadiusKm,
      distanceAnchor,
      setDistanceAnchor,
      userLocation,
      setUserLocation,
    }),
    [mode, searchQuery, selectedCategory, radiusKm, distanceAnchor, userLocation]
  );

  return <ModeContext.Provider value={value}>{children}</ModeContext.Provider>;
};

export const useMode = () => useContext(ModeContext);
