const CJK = ['PingFang SC', 'Noto Sans SC', 'Microsoft YaHei'];

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter Variable', ...CJK, 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono Variable', 'ui-monospace', 'Consolas', ...CJK, 'monospace'],
      },
      colors: {
        ink: {
          50: '#f5f5f7',
          100: '#e7e7eb',
          200: '#c8c8d0',
          300: '#9a9aa6',
          400: '#6c6c7a',
          500: '#494956',
          600: '#2f2f3a',
          700: '#1f1f28',
          800: '#15151c',
          900: '#0b0b10',
          950: '#06060a',
        },
        accent: {
          c: '#22d3ee',
          m: '#ec4899',
        },
      },
      boxShadow: {
        glow: '0 0 0 1px rgba(255,255,255,0.06), 0 20px 60px -20px rgba(0,0,0,0.6)',
        card: '0 1px 0 0 rgba(255,255,255,0.04) inset, 0 20px 50px -30px rgba(0,0,0,0.7)',
      },
      backgroundImage: {
        'grid-fade':
          'radial-gradient(ellipse at top, rgba(168,85,247,0.10), transparent 60%), radial-gradient(ellipse at bottom, rgba(34,211,238,0.08), transparent 60%)',
      },
    },
  },
  plugins: [],
};
