/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/renderer/**/*.{js,ts,jsx,tsx,html}', './index.html'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // 剪映风格 — 青蓝强调 + 紫粉点缀 + 深灰中性
        brand: {
          DEFAULT: '#29CCFF',
          blue: '#29CCFF',
          purple: '#EE49FD',
          green: '#34C759',
          orange: '#FF9F0A'
        },
        // 面板层级 — CSS 变量
        surface: {
          950: 'var(--color-surface-950)',
          900: 'var(--color-surface-900)',
          880: 'var(--color-surface-880)',
          850: 'var(--color-surface-850)',
          800: 'var(--color-surface-800)',
          750: 'var(--color-surface-750)',
          700: 'var(--color-surface-700)',
          650: 'var(--color-surface-650)',
          600: 'var(--color-surface-600)',
          500: 'var(--color-surface-500)',
          400: 'var(--color-surface-400)'
        },
        text: {
          primary: 'var(--color-text-primary)',
          secondary: 'var(--color-text-secondary)',
          muted: 'var(--color-text-muted)',
          dim: 'var(--color-text-dim)'
        },
        functional: {
          success: '#34C759',
          warning: '#FF9F0A',
          error: '#FF453A',
          info: '#29CCFF'
        }
      },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"PingFang SC"', '"Segoe UI"', 'system-ui', 'sans-serif'],
        mono: ['"SF Mono"', '"Menlo"', '"Monaco"', 'monospace']
      },
      fontSize: {
        '2xs': ['11px', '16px'],
        'xs': ['12px', '16px'],
        'sm': ['13px', '18px'],
        'base': ['14px', '20px'],
        'lg': ['16px', '22px']
      },
      spacing: {
        '0.75': '3px',
        '1.25': '5px'
      },
      borderRadius: {
        'sm': '3px',
        'DEFAULT': '4px',
        'md': '6px',
        'lg': '8px'
      },
      backgroundImage: {
        'brand-gradient': 'linear-gradient(135deg, #EE49FD 0%, #29CCFF 100%)'
      }
    }
  },
  plugins: [require('tailwindcss-animate')]
}
