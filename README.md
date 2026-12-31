# Meeshy

> Real-time multilingual messaging platform with AI-powered translation and voice cloning capabilities.

[![Node.js](https://img.shields.io/badge/Node.js-22.0+-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Python](https://img.shields.io/badge/Python-3.11+-3776AB?logo=python&logoColor=white)](https://python.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9.3-3178C6?logo=typescript&logoColor=white)](https://typescriptlang.org/)
[![pnpm](https://img.shields.io/badge/pnpm-9.15.0-F69220?logo=pnpm&logoColor=white)](https://pnpm.io/)
[![Turborepo](https://img.shields.io/badge/Turborepo-2.7.4-EF4444?logo=turborepo&logoColor=white)](https://turbo.build/)
[![Next.js](https://img.shields.io/badge/Next.js-15.3.5-000000?logo=next.js&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19.2.3-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Fastify](https://img.shields.io/badge/Fastify-5.6.2-000000?logo=fastify&logoColor=white)](https://fastify.dev/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115.6-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB-8.0-47A248?logo=mongodb&logoColor=white)](https://mongodb.com/)
[![Redis](https://img.shields.io/badge/Redis-8--alpine-DC382D?logo=redis&logoColor=white)](https://redis.io/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)](https://docker.com/)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

---

## Platform Overview

Meeshy is a production-ready messaging platform that enables seamless cross-language communication. Users can send messages in their native language, and recipients receive them translated with optional AI-generated voice that preserves the sender's vocal characteristics.

### Key Features

- **Real-time Translation** - Instant message translation across 8+ languages using HuggingFace transformers
- **Voice Cloning** - AI-generated audio that mimics the sender's voice using Chatterbox TTS
- **Speech-to-Text** - Voice message transcription with faster-whisper (CTranslate2 optimized)
- **End-to-End Encryption** - Optional Signal Protocol encryption with three security modes
- **Cross-Platform** - Web (PWA) and iOS native applications with real-time sync
- **Real-time Presence** - Live online status and typing indicators via Socket.io
- **Voice Messages** - Speech-to-text transcription with automatic translation

---

## Architecture

```
                                    ┌─────────────────────────────────────────────────────────────────────────────┐
                                    │                              CLIENTS                                        │
                                    ├─────────────────────────────────────────────────────────────────────────────┤
                                    │                                                                              │
                                    │    ┌──────────────────┐    ┌──────────────────┐    ┌──────────────────┐     │
                                    │    │   Web (Next.js)  │    │   iOS (SwiftUI)  │    │  Android (Soon)  │     │
                                    │    │     :3100        │    │     Native       │    │      Native      │     │
                                    │    │   React 19.2.3   │    │   iOS 16+        │    │                  │     │
                                    │    │   TypeScript     │    │   Combine        │    │                  │     │
                                    │    └────────┬─────────┘    └────────┬─────────┘    └────────┬─────────┘     │
                                    │             │                       │                       │               │
                                    │             └───────────────────────┼───────────────────────┘               │
                                    │                                     │                                       │
                                    │                    HTTP/REST + WebSocket (Socket.io 4.8.3)                  │
                                    │                                     │                                       │
                                    └─────────────────────────────────────┼───────────────────────────────────────┘
                                                                          │
┌─────────────────────────────────────────────────────────────────────────┼───────────────────────────────────────────────────────────────────────────┐
│                                                         REVERSE PROXY (Traefik v3.6)                                                                │
│                                                         • Auto SSL (Let's Encrypt)                                                                  │
│                                                         • Load Balancing                                                                            │
│                                                         • Dynamic Routing                                                                           │
└─────────────────────────────────────────────────────────────────────────┼───────────────────────────────────────────────────────────────────────────┘
                                                                          │
┌─────────────────────────────────────────────────────────────────────────┼───────────────────────────────────────────────────────────────────────────┐
│                                                                  GATEWAY LAYER                                                                      │
├─────────────────────────────────────────────────────────────────────────┼───────────────────────────────────────────────────────────────────────────┤
│                                                                         ▼                                                                           │
│                                              ┌────────────────────────────────────────┐                                                             │
│                                              │      Gateway (Fastify 5.6.2)           │                                                             │
│                                              │               :3000                    │                                                             │
│                                              │   • REST API endpoints                 │                                                             │
│                                              │   • WebSocket handlers (Socket.io)    │                                                             │
│                                              │   • Authentication (JWT + bcrypt)     │                                                             │
│                                              │   • Real-time broadcasting            │                                                             │
│                                              │   • Rate limiting (@fastify/rate-limit)│                                                             │
│                                              │   • File uploads (Sharp processing)   │                                                             │
│                                              │   • Push notifications (Firebase)     │                                                             │
│                                              └───────────────────┬────────────────────┘                                                             │
│                                                                  │                                                                                  │
└──────────────────────────────────────────────────────────────────┼──────────────────────────────────────────────────────────────────────────────────┘
                                                                   │
                    ┌──────────────────────────────────────────────┼──────────────────────────────────────────────┐
                    │                                              │                                              │
                    ▼                                              ▼                                              ▼
┌───────────────────────────────────┐  ┌───────────────────────────────────────┐  ┌───────────────────────────────────────────────────────────────┐
│       MongoDB 8.0 :27017          │  │         Redis 8-alpine :6379          │  │              Translator (FastAPI 0.115.6)                     │
│       ─────────────────           │  │         ────────────────────          │  │                       :8000                                   │
│   • Users & Profiles              │  │   • Session storage                   │  │   ───────────────────────────────────────                     │
│   • Messages & Threads            │  │   • Real-time cache                   │  │   • Translation (HuggingFace Transformers)                   │
│   • Conversations                 │  │   • Pub/Sub messaging                 │  │   • STT (faster-whisper 1.2.1 - CTranslate2)                 │
│   • Translations cache            │  │   • Rate limit counters               │  │   • TTS (chatterbox-tts 0.1.6 - Apache 2.0)                  │
│   • Attachments metadata          │  │   • Typing indicators                 │  │   • Voice cloning (speaker embedding)                        │
│   • Voice samples                 │  │   • Presence status                   │  │   • Audio processing (librosa, pydub)                        │
│                                   │  │                                       │  │                                                               │
│   Access: Prisma 6.19.1 ORM       │  │   Access: ioredis 5.9.1               │  │   Communication: ZeroMQ 6.5.0 + gRPC 1.69.0                  │
│   Replica Set for transactions    │  │   Cluster-ready                       │  │   Push/Pull + Pub/Sub patterns                               │
└───────────────────────────────────┘  └───────────────────────────────────────┘  └───────────────────────────────────────────────────────────────┘
```

### Communication Flow

```
┌─────────────┐      HTTPS/WSS       ┌─────────────┐      ZeroMQ Push      ┌─────────────┐
│   Client    │ ──────────────────► │   Gateway   │ ──────────────────► │ Translator  │
│  (Web/iOS)  │                      │  (Fastify)  │                      │  (FastAPI)  │
└─────────────┘                      └─────────────┘                      └─────────────┘
       │                                    │                                    │
       │ 1. Send message                    │ 2. Store in MongoDB                │
       │    (REST/WebSocket)                │    (Prisma ORM)                    │
       │                                    │                                    │
       │                                    │ 3. Queue translation task          │
       │                                    │    (ZeroMQ push)                   │
       │                                    │                                    │
       │                                    │ ◄──────────────────────────────────┤
       │                                    │ 4. Receive translation             │
       │                                    │    (ZeroMQ subscribe)              │
       │                                    │                                    │
       │ ◄──────────────────────────────────┤ 5. Broadcast to recipients         │
       │ 6. Real-time update                │    (Socket.io rooms)               │
       │    (WebSocket)                     │                                    │
```

### Data Flow Patterns

| Flow | Protocol | Use Case |
|------|----------|----------|
| **Client → Gateway** | HTTP REST | CRUD operations (messages, users, conversations) |
| **Client ↔ Gateway** | Socket.io (WebSocket) | Real-time messaging, presence, typing indicators |
| **Gateway → Translator** | ZeroMQ Push | Async ML task queuing (translation, STT, TTS) |
| **Translator → Gateway** | ZeroMQ Pub/Sub | Task completion notifications |
| **Gateway ↔ MongoDB** | Prisma ORM | Data persistence with type safety |
| **Gateway ↔ Redis** | ioredis | Session cache, rate limiting, pub/sub |

---

## Technology Stack

### Frontend - `apps/web`

| Technology | Version | Justification |
|------------|---------|---------------|
| **Next.js** | `15.3.5` | App Router with React Server Components (RSC), Server-Side Rendering (SSR), Static Site Generation (SSG), built-in image optimization, and API routes. The leading React framework for production applications with excellent DX and performance. |
| **React** | `19.2.3` | Latest stable with concurrent rendering, Server Components, and Actions API. Provides improved performance and better developer experience over previous versions. |
| **TypeScript** | `5.9.3` | Full type safety across the entire codebase, enhanced IDE support with autocompletion, and compile-time error detection. Essential for large-scale applications. |
| **TailwindCSS** | `3.4.19` | Utility-first CSS framework with JIT (Just-In-Time) compilation for minimal bundle size. Enables rapid prototyping while maintaining a consistent design system. |
| **Socket.io-client** | `4.8.3` | Reliable WebSocket implementation with automatic reconnection, room support for group messaging, binary streaming for voice messages, and fallback to HTTP long-polling. |
| **Zustand** | `5.0.10` | Lightweight state management (2KB gzipped) with minimal boilerplate. Simpler than Redux with excellent TypeScript support, perfect for React 19's concurrent features. |
| **TanStack Query** | `5.90.16` | Server state management with automatic caching, background refetching, and optimistic updates. Handles API data fetching with minimal code. |
| **Radix UI** | `latest` | Unstyled, accessible UI primitives that are WAI-ARIA compliant. Provides solid accessibility foundation while allowing custom styling with Tailwind. |
| **Framer Motion** | `12.26.1` | Production-ready animations with gesture support, layout animations, and exit animations. Provides smooth UX transitions without performance overhead. |
| **Jest** | `30.2.0` | Modern testing framework with native ESM support, fast parallel execution, and excellent React Testing Library integration. |

### Gateway Service - `services/gateway`

| Technology | Version | Justification |
|------------|---------|---------------|
| **Fastify** | `5.6.2` | 2-3x faster than Express.js with built-in JSON schema validation, plugin architecture, and TypeScript-first design. Optimal for high-throughput API servers. |
| **Prisma** | `6.19.1` | Type-safe ORM with auto-generated TypeScript client, visual database browser (Prisma Studio), and MongoDB support. Ensures database queries are type-checked at compile time. |
| **Socket.io** | `4.8.3` | Real-time bidirectional communication with room-based broadcasting for conversations, binary support for voice messages, and automatic client reconnection handling. |
| **MongoDB Driver** | `6.21.0` | Native MongoDB driver for advanced queries, change streams for real-time sync, and transaction support with replica sets. |
| **ioredis** | `5.9.1` | High-performance Redis client with cluster support, Lua scripting for atomic operations, pipelining for batch commands, and built-in reconnection logic. |
| **gRPC** | `1.14.3` | Efficient binary protocol for service-to-service communication using Protocol Buffers. Provides streaming support for audio data transfer. |
| **ZeroMQ** | `6.5.0` | Async messaging patterns (push/pull for load balancing, pub/sub for broadcasting). Handles ML task queuing without blocking the main event loop. |
| **JSON Web Tokens** | `9.0.3` | Stateless authentication with RS256 asymmetric signing support. Enables horizontal scaling without session storage overhead. |
| **bcrypt** | `6.0.0` | Industry-standard password hashing with configurable work factor. Protects user credentials with computationally expensive hashing. |
| **Firebase Admin** | `13.6.0` | Server-side SDK for push notifications to iOS/Android devices. Provides reliable message delivery with topic-based broadcasting. |
| **Sharp** | `0.34.5` | High-performance image processing for avatar resizing, format conversion (WebP), and thumbnail generation. 10x faster than ImageMagick. |
| **Pino** | `9.14.0` | Ultra-fast JSON logger (5x faster than Winston) with low overhead. Essential for high-throughput services requiring structured logging. |

### Translator Service - `services/translator`

| Technology | Version | Justification |
|------------|---------|---------------|
| **FastAPI** | `0.115.6` | Modern async Python framework with automatic OpenAPI documentation, Pydantic validation, and dependency injection. Optimal for ML service APIs. |
| **Uvicorn** | `0.34.0` | ASGI server with HTTP/2 support, optimal for async workloads. Provides excellent performance for CPU-bound ML inference tasks. |
| **faster-whisper** | `1.2.1` | CTranslate2-optimized Whisper model that runs 4x faster than OpenAI's original implementation with 50% less memory usage. Essential for real-time STT. |
| **chatterbox-tts** | `0.1.6` | Apache 2.0 licensed TTS with voice cloning capability. Production-ready for commercial use, supports speaker embedding for voice preservation. |
| **Transformers** | `latest` | HuggingFace NLP models (MBART, M2M100) for neural machine translation. Provides state-of-the-art translation quality across 100+ languages. |
| **PyTorch** | `latest` | ML framework backing all models with CUDA support for GPU acceleration. Enables efficient batch processing for translation tasks. |
| **Pydantic** | `2.10.5` | Data validation with JSON Schema generation, seamlessly integrates with FastAPI for request/response validation. |
| **Prisma (Python)** | `0.15.0` | Same schema as Node.js services ensuring database consistency. Provides type-safe async database access from Python. |
| **gRPC** | `1.69.0` | Binary protocol for communication with gateway service. Streaming support enables efficient audio data transfer. |
| **Librosa** | `0.11.0` | Audio analysis library for feature extraction, resampling, and preprocessing. Essential for voice cloning speaker embedding. |
| **Pytest** | `8.3.4` | Async test support, fixtures, and parametrized testing. Provides comprehensive test coverage for ML service endpoints. |

### Shared Package - `packages/shared`

| Technology | Version | Justification |
|------------|---------|---------------|
| **Prisma** | `6.19.1` | Single source of truth for database schema shared across all services. Ensures type consistency between Gateway and Translator. |
| **Zod** | `3.25.76` | Runtime validation matching TypeScript types with schema inference. Validates API payloads at runtime while maintaining type safety. |
| **TypeScript** | `5.9.3` | Shared type definitions exported to frontend and backend. Eliminates type drift between services. |
| **Signal Protocol** | `0.58.3` | Optional E2E encryption using the same protocol as Signal and WhatsApp. Provides perfect forward secrecy and post-compromise security. |
| **Vitest** | `3.2.4` | Fast unit testing framework with native ESM support, compatible with Jest API. 10x faster than Jest for pure TypeScript packages. |

### Mobile - `apps/ios`

| Technology | Details | Justification |
|------------|---------|---------------|
| **SwiftUI** | iOS 17+ | Modern declarative UI framework with native performance and built-in animations. Provides consistent design language across Apple devices. |
| **Swift** | 5.9+ (Swift 6 concurrency) | Full strict concurrency checking enabled. Actors, Sendable, and async/await throughout. |
| **Combine** | Native | Reactive data flow for Socket.IO events and real-time updates. |
| **MVVM** | Pattern | Separation of concerns with testable ViewModel layer via protocol-based dependency injection. |
| **MeeshySDK** | Local SPM | Dual-target Swift SDK (core + UI). Auth, networking, Socket.IO, unified cache (GRDB + disk), models. |
| **Socket.io-client** | 16.1 | Real-time messaging with feature parity to web client. |
| **GRDB** | SQLite | L1 dictionary + L2 SQLite cache with dirty tracking, LRU eviction, stale-while-revalidate. |
| **Kingfisher** | 7.10 | Async image loading with disk + memory caching for avatars and media. |
| **WhisperKit** | 0.9 | On-device speech recognition for voice messages. |

### Infrastructure

| Technology | Version | Justification |
|------------|---------|---------------|
| **Docker** | `Compose` | Containerization for consistent development and production environments. Enables reproducible deployments across any infrastructure. |
| **Traefik** | `v3.6` | Dynamic reverse proxy with automatic Let's Encrypt SSL certificates, Docker-native service discovery, and load balancing. |
| **MongoDB** | `8.0` | Document database with replica set for ACID transactions, flexible schema for evolving data models, and change streams for real-time sync. |
| **Redis** | `8-alpine` | In-memory data store for session cache, rate limiting counters, and pub/sub messaging. Sub-millisecond latency for real-time features. |
| **Nginx** | `alpine` | Static file serving for user uploads with caching headers and gzip compression. Lightweight container for CDN-like performance. |
| **Node.js** | `22.0+` | LTS version with native ESM modules, built-in fetch API, and improved performance. Required for latest Fastify and Next.js features. |
| **Python** | `3.11+` | Required for ML libraries with async support and type hints. Chatterbox TTS specifically requires Python 3.11. |
| **pnpm** | `9.15.0` | Fast, disk-efficient package manager with strict dependency resolution. 2x faster than npm with 50% less disk usage. |
| **Turborepo** | `2.7.4` | Monorepo build orchestration with remote caching, parallel task execution, and intelligent task scheduling based on file changes. |
| **Playwright** | `1.57.0` | Cross-browser E2E testing with auto-waiting, network interception, and mobile emulation. Provides reliable integration tests. |

---

## Project Structure

```
meeshy/
├── apps/                           # Client applications
│   ├── web/                        # Next.js 15 web application
│   │   ├── app/                    # App Router pages and layouts
│   │   ├── components/             # React components (UI, features)
│   │   ├── lib/                    # Utilities, hooks, helpers
│   │   ├── services/               # API clients, WebSocket handlers
│   │   ├── stores/                 # Zustand state stores
│   │   └── public/                 # Static assets (icons, images)
│   ├── ios/                        # SwiftUI iOS application
│   │   ├── Meeshy/                 # Main app target
│   │   │   ├── Views/              # SwiftUI views
│   │   │   ├── ViewModels/         # MVVM view models
│   │   │   ├── Models/             # Data models
│   │   │   └── Services/           # API and WebSocket services
│   │   └── MeeshyTests/            # Unit tests
│   └── docs/                       # Documentation site
│
├── services/                       # Backend microservices
│   ├── gateway/                    # Fastify API & WebSocket server
│   │   ├── src/
│   │   │   ├── routes/             # API endpoints (REST)
│   │   │   ├── socketio/           # WebSocket event handlers
│   │   │   ├── services/           # Business logic layer
│   │   │   ├── middleware/         # Auth, validation, rate limiting
│   │   │   └── config/             # Environment configuration
│   │   └── __tests__/              # Jest unit & integration tests
│   └── translator/                 # FastAPI ML service
│       ├── src/
│       │   ├── api/                # API routes (FastAPI)
│       │   ├── services/           # Translation, STT, TTS logic
│       │   ├── models/             # ML model loaders & management
│       │   └── workers/            # ZeroMQ task workers
│       └── tests/                  # Pytest unit & integration tests
│
├── packages/                       # Shared libraries
│   ├── shared/                     # Cross-service TypeScript package
│   │   ├── prisma/                 # Database schema
│   │   │   └── schema.prisma       # MongoDB models (single source)
│   │   ├── types/                  # TypeScript definitions
│   │   ├── utils/                  # Shared utilities
│   │   └── encryption/             # Signal Protocol implementation
│   └── MeeshySDK/                  # Swift SDK for iOS
│       ├── Sources/MeeshySDK/      # Core target (auth, networking, cache, models)
│       └── Sources/MeeshyUI/       # UI target (SwiftUI components)
│
├── infrastructure/                 # DevOps configuration
│   ├── docker/
│   │   ├── compose/                # Docker Compose files
│   │   │   ├── docker-compose.dev.yml     # Development with hot reload
│   │   │   ├── docker-compose.local.yml   # Local full stack
│   │   │   └── docker-compose.prod.yml    # Production deployment
│   │   ├── images/                 # Custom Dockerfiles
│   │   │   ├── web/Dockerfile      # Next.js container
│   │   │   ├── gateway/Dockerfile  # Fastify container
│   │   │   └── translator/Dockerfile # FastAPI container
│   │   ├── nginx/                  # Nginx configs (static files)
│   │   └── caddy/                  # Caddy server configs
│   └── envs/                       # Environment templates
│       └── .env.example
│
├── scripts/                        # Build & deployment scripts
│   ├── development/                # Local dev utilities
│   └── production/                 # Production deployment scripts
│
├── tests/                          # E2E tests (Playwright)
│   └── e2e/                        # End-to-end test suites
│
├── package.json                    # Workspace root configuration
├── pnpm-workspace.yaml             # pnpm workspace definition
├── turbo.json                      # Turborepo task configuration
├── Makefile                        # Build automation recipes
└── tsconfig.json                   # TypeScript base configuration
```

---

## Encryption & Security

Meeshy provides **industry-leading encryption** with three modes designed to balance security and functionality. Users can choose the level of protection that fits their needs.

### Encryption Modes

| Mode | Security Level | Translation | Use Case |
|------|----------------|-------------|----------|
| **None** (default) | Standard | Server-side | Public/casual conversations |
| **Server** | High | Server-side | Business conversations requiring translation |
| **Hybrid** | Very High | Server-side | High security with server-assisted translation |
| **E2EE** | Maximum | Edge-only (Coming Soon) | Maximum privacy - no server processing, all ML on-device |

### Mode Details

#### No Encryption (Default)
- Messages stored and transmitted in plaintext
- Full translation support with AI-powered accuracy
- Suitable for public conversations and casual messaging
- **Default for all new conversations**

#### Server-Side Encryption (`server`)
- **Protocol**: AES-256-GCM (Advanced Encryption Standard)
- Messages encrypted at rest and in transit
- Server can decrypt for translation processing
- Keys managed securely in server vault
- **Best for**: Teams needing both security and translation

#### Hybrid Encryption (`hybrid`)
- **Protocol**: Signal Protocol v3 + AES-256-GCM (Double Layer)
- **E2EE Layer**: Client-side Signal Protocol encryption (only sender/recipient can decrypt)
- **Server Layer**: Additional AES-256-GCM encryption for translation
- Messages are double-encrypted for maximum protection
- Translation still works via the server layer
- **Best for**: High-security environments requiring translation

#### End-to-End Encryption (`e2ee`)
- **Protocol**: Signal Protocol v3 (same as WhatsApp, Signal)
- Messages encrypted on sender's device, decrypted only on recipient's device
- **Server CANNOT read messages** - this is by design
- **Edge Translation** (Coming Soon): On-device ML for translation without server access
- **Best for**: Maximum privacy with future on-device translation capabilities

### Encryption Technologies

| Component | Technology | Why It's Best-in-Class |
|-----------|------------|------------------------|
| **E2EE Protocol** | Signal Protocol v3 | Used by Signal, WhatsApp, Facebook Messenger. Open-source, audited, quantum-resistant key exchange. |
| **Server Encryption** | AES-256-GCM | NIST-approved, military-grade. 256-bit keys with authenticated encryption. |
| **Key Exchange** | X3DH + Double Ratchet | Perfect forward secrecy. Compromised keys don't expose past messages. |
| **Key Storage** | Secure Vault | Keys never leave the server. Hardware-backed in production. |
| **Transport** | TLS 1.3 | Latest transport security. Zero round-trip handshakes. |

---

## Getting Started

### Prerequisites

| Requirement | Version | Installation |
|-------------|---------|--------------|
| Node.js | `>=22.0.0` | [nodejs.org](https://nodejs.org/) or `nvm install 22` |
| pnpm | `>=9.0.0` | `npm install -g pnpm` |
| Python | `3.11.x` | [python.org](https://python.org/) or `pyenv install 3.11.13` |
| Docker | `latest` | [docker.com](https://docker.com/get-started) |

### Quick Start

```bash
# Clone repository
git clone https://github.com/isopen-io/meeshy.git
cd meeshy

# Install dependencies (Prisma client auto-generated via postinstall)
pnpm install

# Start infrastructure (MongoDB, Redis)
pnpm docker:up

# Start all services in development mode
pnpm dev
```

### Service URLs

| Service | URL | Description |
|---------|-----|-------------|
| Frontend | http://localhost:3100 | Next.js web application |
| Gateway API | http://localhost:3000 | REST API & WebSocket |
| Translator | http://localhost:8000 | ML translation service |
| MongoDB | mongodb://localhost:27017 | Database |
| Redis | redis://localhost:6379 | Cache & sessions |

---

## Development Commands

```bash
# ─────────────────────────────────────────────────────────────
# DEVELOPMENT
# ─────────────────────────────────────────────────────────────
pnpm dev                    # Start all services (Turborepo)
pnpm dev:web                # Start frontend only
pnpm dev:gateway            # Start gateway only
pnpm dev:translator         # Start translator only
pnpm start                  # Start all services in production mode

# ─────────────────────────────────────────────────────────────
# BUILD
# ─────────────────────────────────────────────────────────────
pnpm build                  # Build all packages
pnpm build:web              # Build frontend
pnpm build:gateway          # Build gateway
pnpm build:translator       # Build translator

# ─────────────────────────────────────────────────────────────
# TESTING
# ─────────────────────────────────────────────────────────────
pnpm test                   # Run all tests
pnpm test:web               # Frontend tests (Jest)
pnpm test:gateway           # Gateway tests (Jest)
pnpm test:translator        # Translator tests (Pytest)
pnpm test:coverage          # With coverage reports

# ─────────────────────────────────────────────────────────────
# CODE QUALITY
# ─────────────────────────────────────────────────────────────
pnpm lint                   # ESLint all packages
pnpm type-check             # TypeScript validation

# ─────────────────────────────────────────────────────────────
# iOS
# ─────────────────────────────────────────────────────────────
./apps/ios/meeshy.sh build    # Build only
./apps/ios/meeshy.sh run      # Build + install + launch + logs
./apps/ios/meeshy.sh test     # Run unit tests

# ─────────────────────────────────────────────────────────────
# DOCKER
# ─────────────────────────────────────────────────────────────
pnpm docker:up              # Start infrastructure
pnpm docker:down            # Stop all containers
pnpm docker:logs            # View container logs
pnpm docker:build           # Build custom images
pnpm docker:dev             # Start dev infrastructure
```

---

## Testing Strategy

| Level | Framework | Scope | Location |
|-------|-----------|-------|----------|
| **Unit** | Jest 30.2.0 / Pytest 8.3.4 | Functions, utilities, services | `services/*/tests/`, `apps/web/__tests__/` |
| **Unit (iOS)** | XCTest / Swift Testing | ViewModels, services, SDK models | `apps/ios/MeeshyTests/`, `packages/MeeshySDK/Tests/` |
| **Integration** | Jest / Pytest | API endpoints, middleware | `services/*/__tests__/integration/` |
| **E2E** | Playwright 1.57.0 | User workflows | `tests/e2e/` |
| **Component** | React Testing Library | UI components | `apps/web/__tests__/components/` |

---

## Deployment

`dev` deploys itself to **staging**. **Production** never deploys itself: it is promoted on demand.

| | Staging | Production |
|---|---|---|
| Web | https://staging.meeshy.me | https://meeshy.me |
| Gateway API | https://gate.staging.meeshy.me | https://gate.meeshy.me |
| Folder on the server | `/opt/meeshy/staging` | `/opt/meeshy/production` |
| Trigger | push to `dev` (`docker.yml`) | manual run of `promote-production.yml` |
| Image | built from `dev` | the exact digest staging is running, never a rebuild |

Both run on one physical server, in two folders, with separate databases, Redis instances and secrets.

### Docker Images

| Service | Image |
|---|---|
| Web | `isopen/meeshy-webapp` (the same image everywhere, configured when the container starts) |
| Gateway | `isopen/meeshy-gateway` |
| Translator | `isopen/meeshy-translator` |
| Agent | `isopen/meeshy-agent` |

### Promoting to production

1. CI, iOS, iOS SDK and Android are green **on the commit being shipped**.
2. That commit is served by staging (`curl https://gate.staging.meeshy.me/health` shows it under `build.commit`) and has been checked there; the check is written down in an issue or PR comment.
3. If the schema, a job, a migration or an index changed, the owner's written approval is in a comment.
4. Read the current state, then promote:

```bash
gh workflow run promote-production.yml --ref dev -f action=status

gh workflow run promote-production.yml --ref dev -f action=promote \
  -f gateway=sha256:<digest> -f agent=sha256:<digest> \
  -f translator=sha256:<digest> -f webapp=sha256:<digest> \
  -f recette=<staging check comment URL> \
  -f feu_vert_porteur=<approval comment URL>
```

Roll back (gateway and agent always together):

```bash
gh workflow run promote-production.yml --ref dev -f action=rollback -f gateway=rollback -f agent=rollback
```

Before rolling the web back (`-f webapp=rollback`) across commits `301545b7c25` or `c1828d489b8` (#8682): messages and shares still waiting to be sent are stored one row each since then, and the older version does not read those rows. They are kept on the device, not sent and not shown, and signing out of the older version does not erase them. They leave by themselves once the newer version is back. Prefer a corrective release to a long rollback.

A promotion replaces images only. It does **not** copy the compose files, `dynamic.yaml` or `.env`: apply a setting on the server **before** the promotion that needs it.

## Staging and Production Configuration

Each environment reads three files in its folder on the server:

| File | Content |
|---|---|
| `.env` | secrets and values, never committed |
| `docker-compose.yml` | services, variables passed to each one, Traefik routes |
| `config/dynamic.yaml` | shared Traefik middlewares |

**The server files differ from the ones in this repository.** Never overwrite them with the repository version: port the change by hand. For example, `rate-limit@file` and `gateway-unavailable` exist in the repository's `dynamic.yaml` but not on the server; a route naming a missing middleware is dropped by Traefik.

### Required variables

The compose files refuse to start without these. Staging requires a subset.

| Variable | Purpose |
|---|---|
| `JWT_SECRET` | signs sessions |
| `MONGODB_PASSWORD` | database password |
| `READER_KEY_HMAC_SECRET` | recognises a reader without an account; never rotate it |
| `ADMIN_PASSWORD`, `MEESHY_PASSWORD`, `ATABETH_PASSWORD` | initial accounts |
| `ALLOWED_ORIGINS`, `CORS_ORIGINS`, `FRONTEND_URL` | allowed web origins |

### Variables that switch a feature on

Without them the gateway starts, but the feature is off or refuses to write.

| Variable | Feature | Generate with |
|---|---|---|
| `ENCRYPTION_MASTER_KEY` | messages encrypted at rest; losing it makes them unreadable | `openssl rand -base64 32` |
| `KERNEL_OPAQUE_SERVER_SETUP` | My Kernel; losing it makes every vault impossible to open | `npx @serenity-kit/opaque@1.1.0 create-server-setup` |
| `ATTACHMENT_URL_SIGNING_KEY` | signed addresses of protected files | `openssl rand -base64 32` |
| `SECRETS_AT_REST_KEY` | storing the agent's provider key | `openssl rand -base64 32` |
| `AGENT_INTERNAL_TOKEN` | gateway to agent calls; same value on both services | `openssl rand -hex 32` |
| `SEARCH_FINGERPRINT_SECRET` | search fingerprints | `openssl rand -hex 32` |
| `KLIPY_IOS_API_KEY`, `KLIPY_WEB_API_KEY`, `KLIPY_ANDROID_API_KEY` | GIFs and stickers, one key per platform | KLIPY console |
| `TURN_EXTERNAL_IP`, `TURN_TLS_SERVERS` | calls behind a firewall that only opens 443 | see `infrastructure/turn-staging.md` |
| `BRING_ENABLED` | Bring (`true` or `false`), set in `docker-compose.yml` | – |

Every secret is **different** in staging and production. Keep a copy of the first two outside the server. The full annotated list is in `infrastructure/envs/.env.example`; the web container's variables are in `infrastructure/webapp-runtime-config.md`.

### Routes kept out of the access log

Traefik records full addresses. Routes whose address carries private data have their own router with `observability.accessLogs=false`:

| Path | Why | Production router | Staging router |
|---|---|---|---|
| `/api/v1/attachments/signed/` | the address opens a protected file | `gateway-signed-files` | `gateway-staging-signed-files` |
| `/api/v1/link-preview` | the address holds the page someone is reading | `gateway-link-preview` | `gateway-staging-link-preview` |

A new route of this kind needs its router on **both** servers before it ships.

### Changing a setting on the server

```bash
cd /opt/meeshy/<staging|production>
cp -p docker-compose.yml docker-compose.yml.bak-$(date -u +%Y%m%dT%H%MZ)
# edit docker-compose.yml or .env, without quotes around values
docker-compose config -q
```

Use `docker-compose` (v2.39), not `docker compose` (v5), which would recreate the database and the routing. The change applies when the service is next recreated: by the next deployment on staging, by the next promotion in production.

### Production URLs (*.meeshy.me)

| Service | Domain | Port |
|---------|--------|------|
| Frontend | meeshy.me | 443 |
| Gateway API | gate.meeshy.me | 443 |
| Translator | ml.meeshy.me | 443 |
| Static Files | static.meeshy.me | 443 |
| Traefik | traefik.meeshy.me | 443 |

MongoDB UI and Redis UI are **not** routed by Traefik (#3640) — they bind to
`127.0.0.1` on the server only. Reach them via SSH tunnel:
`ssh -L 8081:127.0.0.1:8081 -L 8082:127.0.0.1:8082 root@meeshy.me`, then open
`http://localhost:8081` (Mongo) / `http://localhost:8082` (Redis) locally.

---

## Version Summary

| Component | Technology | Version |
|-----------|------------|---------|
| **Frontend** | Next.js | 15.3.5 |
| | React | 19.2.3 |
| | TypeScript | 5.9.3 |
| | TailwindCSS | 3.4.19 |
| | Zustand | 5.0.10 |
| | TanStack Query | 5.90.16 |
| | Socket.io-client | 4.8.3 |
| | Framer Motion | 12.26.1 |
| **Gateway** | Fastify | 5.6.2 |
| | Prisma | 6.19.1 |
| | Socket.io | 4.8.3 |
| | ioredis | 5.9.1 |
| | ZeroMQ | 6.5.0 |
| | gRPC | 1.14.3 |
| | Firebase Admin | 13.6.0 |
| **Translator** | FastAPI | 0.115.6 |
| | Uvicorn | 0.34.0 |
| | faster-whisper | 1.2.1 |
| | chatterbox-tts | 0.1.6 |
| | gRPC | 1.69.0 |
| | Prisma (Python) | 0.15.0 |
| **Database** | MongoDB | 8.0 |
| **Cache** | Redis | 8-alpine |
| **Proxy** | Traefik | v3.6 |
| **Runtime** | Node.js | 22.0+ |
| | Python | 3.11+ |
| **Build** | pnpm | 9.15.0 |
| | Turborepo | 2.7.4 |
| **Testing** | Jest | 30.2.0 |
| | Vitest | 3.2.4 |
| | Pytest | 8.3.4 |
| | Playwright | 1.57.0 |

---

## Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit changes (`git commit -m 'Add amazing feature'`)
4. Push to branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

---

## Licences

> Ingénierie de conformité, pas un avis juridique : la rédaction finale attend l'avocat du projet (#11548). Détail : [`NOTICE`](NOTICE).

- **Les fichiers source** écrits pour Meeshy sont sous licence **MIT** ([`LICENSE`](LICENSE)), sauf mention contraire en tête de fichier ou dans le dossier d'un composant tiers (`packages/LibSignalClient/`, `packages/libsignal-wasm/`, `packages/libsignal-hpke-wasm/` : AGPL-3.0-only).
- **Les binaires distribués qui embarquent [libsignal](https://github.com/signalapp/libsignal)** — l'application iOS, l'application Android, le bundle web avec le moteur WASM et l'image Docker de la passerelle — sont des œuvres sous **AGPL-3.0-only** ([`LICENSES/AGPL-3.0.txt`](LICENSES/AGPL-3.0.txt), texte officiel de la FSF).
- **La Source Correspondante** de chaque binaire est ce dépôt public, au commit exact du build : l'écran *Réglages › À propos › Licences* de chaque application ouvre `https://github.com/isopen-io/meeshy/tree/<commit>` ; l'image de la passerelle porte le commit dans son label OCI `org.opencontainers.image.revision` et dans `GET /health` (`build.commit`). Les recettes de construction de libsignal sont dans le dépôt : `packages/LibSignalClient/scripts/build-signal-ffi-xcframework.sh` (iOS), `packages/libsignal-wasm/build.sh` et `packages/libsignal-hpke-wasm/build.sh` (web), Gradle pour l'AAR publié par Signal (Android).
- **Les avis des composants tiers** sont affichés par l'écran *Licences* de chaque application ; leurs fichiers sont listés dans [`NOTICE`](NOTICE) § 4.

---

<p align="center">
  Built with modern technologies for real-time multilingual communication.
</p>
