# Hale Story Teller

An offline-first audiobook & story manager for desktop. Turn pasted stories into a read-along audiobook: the page text stays side by side with a karaoke-style highlight that follows the narration, powered by an 82M-parameter TTS model running fully local on your GPU (WebGPU). No accounts, no telemetry, no cloud calls at runtime.

![Stack](https://img.shields.io/badge/Tauri-2-blue) ![Stack](https://img.shields.io/badge/React-19-blue) ![Stack](https://img.shields.io/badge/SQLite-embedded-green) ![Stack](https://img.shields.io/badge/Kokoro_82M-local_TTS-purple)

## Features

- **Library** - cover grid or list, sort chips, a Continue hero that resumes the book you last read
- **Book detail** - cover, description, metadata, chapter cards with per-chapter covers
- **Seamless reader** - pages render like a real book (no form boxes); click to edit, paste from clipboard, one-click clear
- **Karaoke playback** - sentence-accurate highlight (real timing data) with an optional per-word interpolated mode, autoscroll, volume/mute, skip-to-start
- **Reading settings** - 10 typefaces (system stacks), text size, line height, letter spacing, highlight granularity - all persisted
- **Full-text search** - SQLite FTS5 across every page, grouped by book and chapter
- **Offline-first TTS** - model, tokenizer, voice and onnxruntime binaries all served locally over a custom Rust protocol; generation runs on WebGPU

## Requirements

- Windows 10/11 with a WebGPU-capable GPU
- Node.js 20+ and Rust (stable)

## Getting started

```bash
npm install
npm run tauri dev
```

The first-run wizard downloads the Kokoro-82M model (~326 MB fp32) once into your chosen data folder. After that, everything runs locally.

## Build

```bash
npm run tauri build
```

## Stack

Tauri 2 (Rust) - React 19 - Vite - Tailwind CSS 4 + shadcn (vanilla) - SQLite (rusqlite) - kokoro-js (transformers.js + onnxruntime-web, WebGPU)

## Project layout

```
src/            React UI (views, sidebar, dialogs, TTS engine)
src/lib/tts/    sentence splitting + synthesis pipeline
src-tauri/      Rust backend: SQLite, IPC commands, local model server
```
