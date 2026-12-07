import React, { useEffect, useState } from 'react';
import { X, Sliders, RotateCcw } from 'lucide-react';
import { useAudio } from '../context/AudioContext';
import { NativeAudio, isNativeAndroid } from '../utils/nativeAudio';

const EQ_PRESETS = {
  Flat: { bands: [0, 0, 0, 0, 0], bassBoost: 0 },
  'Bass Boost': { bands: [650, 350, 0, 100, 200], bassBoost: 650 },
  Pop: { bands: [-150, 300, 500, 300, -100], bassBoost: 250 },
  Rock: { bands: [500, 250, -150, 350, 550], bassBoost: 400 },
  Jazz: { bands: [350, 150, -100, 250, 400], bassBoost: 200 },
  Vocal: { bands: [-250, 100, 600, 450, 100], bassBoost: 0 }
};

export default function EqualizerModal({ isOpen, onClose }) {
  const { eqSettings, updateEqualizer } = useAudio();
  const [eqInfo, setEqInfo] = useState({
    available: isNativeAndroid(),
    minLevel: -1500,
    maxLevel: 1500,
    centerFreqsHz: [60, 230, 910, 3600, 14000]
  });

  useEffect(() => {
    if (!isOpen) return;
    NativeAudio.getEqualizerInfo().then(info => {
      if (info && info.centerFreqsHz?.length) {
        setEqInfo(info);
      }
    }).catch(() => {});
  }, [isOpen]);

  if (!isOpen) return null;

  const formatFreq = (hz) => (hz >= 1000 ? `${(hz / 1000).toFixed(1).replace(/\.0$/, '')}k` : `${hz}`);

  const handlePreset = (name) => {
    const preset = EQ_PRESETS[name];
    if (!preset) return;
    updateEqualizer({
      enabled: true,
      preset: name,
      bands: [...preset.bands],
      bassBoost: preset.bassBoost
    });
  };

  const handleBandChange = (idx, value) => {
    const updatedBands = [...(eqSettings.bands || [0, 0, 0, 0, 0])];
    updatedBands[idx] = Number(value);
    updateEqualizer({
      ...eqSettings,
      enabled: true,
      preset: 'Custom',
      bands: updatedBands
    });
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card eq-modal-card" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Sliders size={20} color="#1ed760" />
            <h2 style={{ margin: 0, fontSize: '1.15rem' }}>Audio Equalizer</h2>
          </div>
          <button className="modal-close-btn" onClick={onClose}><X size={20} /></button>
        </div>

        <div className="eq-body">
          <div className="eq-toggle-row">
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>Hardware Equalizer & Bass Boost</div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                {isNativeAndroid() ? 'Powered by Android Media3 AudioEffect' : 'Active on Android APK build'}
              </div>
            </div>
            <button
              className={`eq-power-btn ${eqSettings.enabled ? 'on' : ''}`}
              onClick={() => updateEqualizer({ ...eqSettings, enabled: !eqSettings.enabled })}
            >
              {eqSettings.enabled ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="eq-presets-row">
            {Object.keys(EQ_PRESETS).map(name => (
              <button
                key={name}
                className={`eq-preset-chip ${eqSettings.preset === name ? 'active' : ''}`}
                onClick={() => handlePreset(name)}
              >
                {name}
              </button>
            ))}
          </div>

          <div className="eq-bands-grid">
            {(eqInfo.centerFreqsHz || [60, 230, 910, 3600, 14000]).slice(0, 5).map((freq, idx) => {
              const val = eqSettings.bands?.[idx] ?? 0;
              return (
                <div key={idx} className="eq-band-col">
                  <span className="eq-band-db">{(val / 100).toFixed(0)}dB</span>
                  <input
                    type="range"
                    min={eqInfo.minLevel ?? -1500}
                    max={eqInfo.maxLevel ?? 1500}
                    step={50}
                    value={val}
                    disabled={!eqSettings.enabled}
                    onChange={(e) => handleBandChange(idx, e.target.value)}
                    className="eq-vertical-slider"
                  />
                  <span className="eq-band-freq">{formatFreq(freq)}Hz</span>
                </div>
              );
            })}
          </div>

          <div className="eq-bass-row">
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>Deep Bass Boost</span>
              <span style={{ fontSize: '0.8rem', color: '#1ed760' }}>{Math.round((eqSettings.bassBoost || 0) / 10)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1000}
              step={25}
              value={eqSettings.bassBoost || 0}
              disabled={!eqSettings.enabled}
              onChange={(e) => updateEqualizer({ ...eqSettings, enabled: true, preset: 'Custom', bassBoost: Number(e.target.value) })}
              style={{ width: '100%', accentColor: '#1ed760' }}
            />
          </div>

          <button className="eq-reset-btn" onClick={() => handlePreset('Flat')}>
            <RotateCcw size={14} /> Reset to Flat
          </button>
        </div>
      </div>
    </div>
  );
}
