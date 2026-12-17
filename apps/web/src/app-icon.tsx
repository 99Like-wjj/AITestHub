import type { CSSProperties } from 'react';
import { SettingOutlined } from '@ant-design/icons';
const paths = {
  spark:
    'M10 3C9 10 8 11 2 12.5c6 1 7 2 8 9 1-7 2-8 8-9.5C12 11 11 10 10 3M19 2v6m-3-3h6',
  grid: 'M4 3h5a1 1 0 011 1v5a1 1 0 01-1 1H4a1 1 0 01-1-1V4a1 1 0 011-1zm11 0h5a1 1 0 011 1v5a1 1 0 01-1 1h-5a1 1 0 01-1-1V4a1 1 0 011-1zM4 14h5a1 1 0 011 1v5a1 1 0 01-1 1H4a1 1 0 01-1-1v-5a1 1 0 011-1zm11 0h5a1 1 0 011 1v5a1 1 0 01-1 1h-5a1 1 0 01-1-1v-5a1 1 0 011-1z',
  file: 'M6 2.5h8L20 8v11a2.5 2.5 0 01-2.5 2.5h-11A2.5 2.5 0 014 19V5a2.5 2.5 0 012.5-2.5M14 3v5h5M8 12h8m-8 4h6',
  check:
    'M9 4H6a2 2 0 00-2 2v13a2 2 0 002 2h12a2 2 0 002-2V6a2 2 0 00-2-2h-3M10 2h4q1 0 1 1v2q0 1-1 1h-4Q9 6 9 5V3q0-1 1-1zM8 13l3 3 5-6',
  api: 'M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  calendar:
    'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18M8 14h1m3 0h1m3 0h1m-9 3.5h1m3 0h1',
  play: 'M8 5l11 7-11 7z',
  bug: 'M7 11h10v4a5 5 0 01-10 0zm1 0V9a4 4 0 118 0v2M8 3l2 2m6-2-2 2M4 7l3 4m13-4-3 4m-14 3h4m10 0h4M4 20l3-3m13 3-3-3m-5-3v5',
  book: 'M12 6c-3-2-6-2-10-1v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  chart: 'M3 3v16q0 2 2 2h16M8 16v-5m5 5V5m5 11V8',
  panel: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M9 4v16',
  moon: 'M20.5 15.5A9 9 0 018.5 3.5a9.1 9.1 0 1012 12z',
  sun: 'M17 12a5 5 0 11-10 0 5 5 0 0110 0zM12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  down: 'M6 9l6 6 6-6',
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  share: 'M14 4h6v6m0-6L10 14m0-10H6Q4 4 4 6v12q0 2 2 2h12q2 0 2-2v-4',
  folder: 'M2 7q0-2 2-2h6l2 2h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z',
  send: 'M12 20V4 m-6 6 6-6 6 6',
  arrow: 'M5 12h14 m-5-5 5 5-5 5',
  x: 'M6 6l12 12M6 18L18 6',
  compose:
    'M12 4H7a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-5 M14 4l6 6 M10 14l1-4 8-8 4 4-8 8-5 1Z',
  'folder-closed':
    'M3 7a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z',
  'folder-open':
    'M3 17V6a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v2 M3 20l3-9h16l-3 9H3Z',
  plus: 'M4 12h16M12 4v16',
  user: 'M16 7a4 4 0 11-8 0 4 4 0 018 0zM4 21a8 7 0 0116 0',
  bell: 'M5 9a7 7 0 0114 0v4l2 4H3l2-4zM10 20q2 3 4 0',
  stack: 'M12 3l10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  tune: 'M4 7h4m4 0h8M4 17h9m4 0h3M12 7a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0zm5 10a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0z',
  bolt: 'M14 2L4 14h7l-1 8 10-13h-7z',
  shield:
    'M12 2 3.5 5.6v5.2c0 5.6 4.7 9.5 8.5 11.2 3.8-1.7 8.5-5.6 8.5-11.2V5.6L12 2Zm-3.7 9.8 2.6 2.6 4.9-5.1',
  search: 'M18 10.5a7.5 7.5 0 11-15 0 7.5 7.5 0 0115 0zM16 16l5 5',
  team: 'M14 7a4 4 0 11-8 0 4 4 0 018 0zM2 21a8 7 0 0116 0M17 4q5 3 0 7m1 4q4 1 4 6',
  clock: 'M21 12a9 9 0 11-18 0 9 9 0 0118 0zM12 7v5l3 2',
  edit: 'M4 15L16 3l5 5L9 20l-6 1zM13 6l5 5M4 15l5 5',
} as const;
export function AppIcon({
  name,
  className,
  style,
}: {
  name: keyof typeof paths | 'more' | 'settings';
  className?: string;
  style?: CSSProperties;
}) {
  if (name === 'settings')
    return (
      <SettingOutlined
        className={`ico app-standard-icon${className ? ` ${className}` : ''}`}
        style={style}
        aria-hidden="true"
      />
    );
  return (
    <svg
      className={`ico${className ? ` ${className}` : ''}`}
      style={style}
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      {name === 'more' ? (
        <>
          {[5, 12, 19].map((cx) => (
            <circle
              key={cx}
              cx={cx}
              cy="12"
              r="1.5"
              fill="currentColor"
              stroke="none"
            />
          ))}
        </>
      ) : (
        <path d={paths[name]} />
      )}
    </svg>
  );
}
