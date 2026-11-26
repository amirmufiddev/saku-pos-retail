import { useState, useEffect } from 'react';

export interface AutoUpdaterState {
  status: 'available' | 'downloading' | 'ready' | 'error' | null;
  version: string | null;
  progress: {
    percent: number;
    bytesPerSecond: number;
    transferred: number;
    total: number;
  } | null;
  errorMessage: string | null;
  installNow: () => void;
  dismiss: () => void;
}

export function useAutoUpdater(): AutoUpdaterState {
  const [status, setStatus] = useState<'available' | 'downloading' | 'ready' | 'error' | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const [progress, setProgress] = useState<{
    percent: number;
    bytesPerSecond: number;
    transferred: number;
    total: number;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const handleData = (data: any) => {
      if (!data) return;
      if (data.info?.version) {
        setVersion(data.info.version);
      }

      if (data.status === 'available' || data.status === 'downloading') {
        setStatus('downloading');
        if (data.progress) {
          setProgress({
            percent: Math.round(data.progress.percent || 0),
            bytesPerSecond: data.progress.bytesPerSecond || 0,
            transferred: data.progress.transferred || 0,
            total: data.progress.total || 0,
          });
        }
      } else if (data.status === 'downloaded') {
        setStatus('ready');
      } else if (data.status === 'error') {
        setStatus('error');
        setErrorMessage(data.error || 'Tidak dapat memeriksa pembaruan.');
        setTimeout(() => {
          setStatus(null);
        }, 8000);
      } else if (data.status === 'not-available') {
        setStatus(null);
      }
    };

    // 1. Fetch cached initial status if sent before React mounted
    if (window.electronAPI?.getInitialUpdateStatus) {
      window.electronAPI.getInitialUpdateStatus().then((initialData) => {
        if (initialData) {
          handleData(initialData);
        }
      }).catch((err) => console.warn('[useAutoUpdater] getInitialUpdateStatus error:', err));
    }

    // 2. Subscribe to live status stream
    if (window.electronAPI?.onUpdateStatus) {
      const unsubscribe = window.electronAPI.onUpdateStatus((data) => {
        handleData(data);
      });

      return () => {
        if (typeof unsubscribe === 'function') unsubscribe();
      };
    }
  }, []);

  const installNow = () => {
    if (window.electronAPI?.restartAndInstall) {
      window.electronAPI.restartAndInstall();
    }
  };

  const dismiss = () => {
    setStatus(null);
  };

  return {
    status,
    version,
    progress,
    errorMessage,
    installNow,
    dismiss,
  };
}
