import { useEffect, useState } from 'react';
import { api } from './api.js';

// Lists only say that an employee has a photo. Each picture is fetched once and kept in memory.
const photos = new Map();

function loadPhoto(id) {
  if (!photos.has(id)) {
    const request = api(`/employees/${id}/photo`)
      .then((res) => res.photo)
      .catch(() => {
        photos.delete(id);
        return null;
      });
    photos.set(id, request);
  }
  return photos.get(id);
}

/** Call after a photo changes, or when someone else signs in. */
export function forgetPhotos() {
  photos.clear();
}

/** The photo of an employee whose list row has `has_photo`, or null until it arrives. */
export function useEmployeePhoto(id) {
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    if (!id) return undefined;
    let active = true;
    loadPhoto(id).then((photo) => {
      if (active) setLoaded({ id, photo });
    });
    return () => {
      active = false;
    };
  }, [id]);
  return loaded?.id === id ? loaded.photo : null;
}
