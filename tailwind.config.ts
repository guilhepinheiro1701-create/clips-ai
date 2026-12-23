import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    container: {
      center: true,
      padding: '2rem',
      screens: { '2xl': '1400px' },
    },
    extend: {
      colors: {
        // White over the room, so the light shows through every surface.
        border: 'rgb(255 255 255 / calc(0.09 * <alpha-value>))',
        input: 'rgb(255 255 255 / calc(0.16 * <alpha-value>))',
        ring: 'oklch(0.74 0.15 var(--hue) / <alpha-value>)',
        background: 'rgb(11 11 12 / <alpha-value>)',
        foreground: 'rgb(244 244 246 / <alpha-value>)',
        raised: 'rgb(22 22 24 / <alpha-value>)',
        surface: { DEFAULT: 'rgb(255 255 255 / calc(0.045 * <alpha-value>))', foreground: 'rgb(244 244 246 / <alpha-value>)' },
        // The accent of the place, in the steps the interface draws with.
        primary: { DEFAULT: 'oklch(0.74 0.15 var(--hue) / <alpha-value>)', foreground: 'rgb(11 11 12 / <alpha-value>)' },
        tint: { DEFAULT: 'oklch(0.84 0.1 var(--hue) / <alpha-value>)', deep: 'oklch(0.53 0.19 var(--hue) / <alpha-value>)' },
        secondary: { DEFAULT: 'rgb(255 255 255 / calc(0.1 * <alpha-value>))', foreground: 'rgb(244 244 246 / <alpha-value>)' },
        destructive: { DEFAULT: 'rgb(255 138 133 / <alpha-value>)', foreground: 'rgb(11 11 12 / <alpha-value>)' },
        success: { DEFAULT: 'rgb(107 227 164 / <alpha-value>)', foreground: 'rgb(11 11 12 / <alpha-value>)' },
        warning: { DEFAULT: 'rgb(255 196 107 / <alpha-value>)', foreground: 'rgb(11 11 12 / <alpha-value>)' },
        working: 'rgb(79 220 242 / <alpha-value>)',
        muted: { DEFAULT: 'rgb(255 255 255 / calc(0.06 * <alpha-value>))', foreground: 'rgb(255 255 255 / calc(0.64 * <alpha-value>))' },
        accent: { DEFAULT: 'rgb(255 255 255 / calc(0.1 * <alpha-value>))', foreground: 'rgb(244 244 246 / <alpha-value>)' },
        popover: { DEFAULT: 'rgb(30 30 33 / <alpha-value>)', foreground: 'rgb(244 244 246 / <alpha-value>)' },
        card: { DEFAULT: 'rgb(255 255 255 / calc(0.06 * <alpha-value>))', foreground: 'rgb(244 244 246 / <alpha-value>)' },
      },
      borderRadius: { sm: '8px', md: '12px', lg: '14px', xl: '20px', '2xl': '26px', '3xl': '32px' },
      fontFamily: {
        sans: ['var(--font-sans)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      transitionTimingFunction: { glide: 'cubic-bezier(0.16, 1, 0.3, 1)' },
      keyframes: {
        'accordion-down': {
          from: { height: '0' },
          to: { height: 'var(--radix-accordion-content-height)' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)' },
          to: { height: '0' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
        'fade-in': {
          from: { opacity: '0', transform: 'translateY(4px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'pulse-ring': {
          '0%': { transform: 'scale(0.9)', opacity: '0.7' },
          '70%': { transform: 'scale(1.6)', opacity: '0' },
          '100%': { transform: 'scale(1.6)', opacity: '0' },
        },
        // Lumi: hovers, beats its wings, glows, and moves its mouth while it writes.
        hover: { '0%, 100%': { transform: 'translateY(2.5%)' }, '50%': { transform: 'translateY(-2.5%)' } },
        wing: { '0%, 100%': { transform: 'scaleX(1)' }, '50%': { transform: 'scaleX(0.72)' } },
        glow: { '0%, 100%': { opacity: '0.55' }, '50%': { opacity: '1' } },
        glance: { '0%, 38%, 100%': { transform: 'none' }, '41%, 56%': { transform: 'translate(3px, -0.6px)' }, '60%, 74%': { transform: 'translate(-3px, 0.4px)' }, '78%': { transform: 'none' } },
        ponder: { '0%, 100%': { transform: 'translate(2.4px, -3px)' }, '50%': { transform: 'translate(-2px, -3.6px)' } },
        read: { '0%': { transform: 'translate(-2.8px, 3.4px)' }, '44%': { transform: 'translate(2.8px, 3.4px)' }, '50%': { transform: 'translate(-2.8px, 4.4px)' }, '94%': { transform: 'translate(2.8px, 4.4px)' }, '100%': { transform: 'translate(-2.8px, 3.4px)' } },
        page: { '0%, 72%': { transform: 'scaleX(1)' }, '100%': { transform: 'scaleX(-1)' } },
        tilt: { '0%, 100%': { transform: 'rotate(-3deg)' }, '50%': { transform: 'rotate(3deg)' } },
        puff: { '0%, 100%': { opacity: '0', transform: 'translateY(3px)' }, '30%, 75%': { opacity: '1', transform: 'none' } },
        hop: { '0%, 52%, 100%': { transform: 'none' }, '58%': { transform: 'scale(1.05, 0.94)' }, '70%': { transform: 'translateY(-10px) scale(0.97, 1.04)' }, '82%': { transform: 'scale(1.05, 0.95)' }, '90%': { transform: 'none' } },
        breathe: { '0%, 100%': { transform: 'none' }, '50%': { transform: 'scale(1.025, 0.975)' } },
        snore: { '0%': { opacity: '0', transform: 'translate(-4px, 6px)' }, '35%': { opacity: '0.8' }, '100%': { opacity: '0', transform: 'translate(5px, -8px)' } },
        talk: { '0%, 100%': { transform: 'scaleY(0.35)' }, '50%': { transform: 'scaleY(1)' } },
        // Pip's eyes: open, and now and then not.
        blink: { '0%, 93.5%, 98.3%, 100%': { transform: 'scaleY(1)' }, '95.7%': { transform: 'scaleY(0.08)' } },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
        shimmer: 'shimmer 2s infinite',
        'fade-in': 'fade-in 0.25s ease-out',
        'pulse-ring': 'pulse-ring 1.8s cubic-bezier(0.24, 0, 0.38, 1) infinite',
        blink: 'blink 4.6s infinite',
        glance: 'glance 7s ease-in-out infinite',
        ponder: 'ponder 3.2s ease-in-out infinite',
        read: 'read 3.6s linear infinite',
        page: 'page 3.6s ease-in-out infinite',
        tilt: 'tilt 3.6s ease-in-out infinite',
        puff: 'puff 2.1s ease-in-out infinite',
        hop: 'hop 2.6s ease-in-out infinite',
        breathe: 'breathe 3.6s ease-in-out infinite',
        snore: 'snore 3.2s ease-in-out infinite',
        hover: 'hover 3.4s ease-in-out infinite',
        wing: 'wing 0.34s ease-in-out infinite',
        glow: 'glow 2.6s ease-in-out infinite',
        'glow-fast': 'glow 0.8s ease-in-out infinite',
        talk: 'talk 0.32s ease-in-out infinite',
      },
    },
  },
  plugins: [require('tailwindcss-animate'), require('@tailwindcss/container-queries')],
};

export default config;
