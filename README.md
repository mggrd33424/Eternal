# ETERNAL — Custom Song 4B/6B Desktop Rhythm Game

원하는 노래 파일(**MP3, WAV, OGG, FLAC, M4A**)을 넣으면 실시간 **STFT 스펙트럼 플럭스 DSP 분석**을 통해 BPM·박자·멜로디 윤곽을 추출하고, 디제이맥스(DJMAX) 스타일의 **4B / 6B 난이도별 채보(NM / HD / MX / SC)**를 자동 생성해 즉시 플레이할 수 있는 PC 데스크톱 리듬게임입니다.

## 주요 기능

- **YouTube 주소(URL) BGA 모드**: 상단 `유튜브 URL 추가` 버튼에 유튜브 영상 주소를 붙여넣으면 공식 임베드 플레이어로 뮤직비디오(BGA)와 함께 4B/6B 플레이가 가능합니다. 내장 **박자 탭(BPM Tapper)**으로 노래에 맞춰 T 키를 눌러 BPM과 첫 박자 싱크를 바로 맞출 수 있습니다.
- **내 노래 무제한 추가 & 영구 저장**: 상단 `음원 파일 추가` 버튼 또는 창에 `MP3 / WAV / OGG / FLAC / M4A` 파일 드래그 앤 드롭만으로 로컬 라이브러리에 저장됩니다. MP3의 ID3 태그(제목·아티스트·앨범 커버)도 자동 추출합니다.
- **DSP 자동 채보 생성 엔진**: 저음(킥/베이스)·중음(보컬/멜로디/스네어)·고음(하이햇/심벌) 3대역 Spectral Flux 분석 + 자동 BPM·박자 위상 추정 + 롱노트(Hold) 자동 감지 + 4B/6B 손배치 최적화.
- **DJMAX 스타일 4B / 6B 플레이 엔진**:
  - 일반 노트 + 롱노트(지속 홀드 틱 콤보)
  - 정밀 판정 (`MAX 100%` / `MAX 90%` / `MAX 70%` / `MAX 40%` / `BREAK`) 및 `FAST / SLOW` 오차 표시
  - `FEVER x2 ~ x5` 시스템 (오토 피버 또는 수동 `SPACE` 발동)
  - 플레이 중 실시간 배속 조절 (`1`/`2` 또는 `↑`/`↓`, `1.0x ~ 9.0x`)
  - Web Audio API 고정밀 오디오 클록 동기화 + 실시간 스펙트럼 비주얼라이저
- **키 설정 & 120 BPM 오디오 싱크 보정기**: 4B/6B 모든 키 자유 리바인딩 및 메트로놈 기반 자동 레이턴시 측정.
- **기본 내장 오리지널 트랙 3곡**: 설치 직후 음원을 넣지 않아도 바로 4B/6B 플레이 테스트 가능 (`STARLIGHT HORIZON`, `NEON OVERDRIVE`, `CRIMSON VELOCITY`).

## 실행 및 PC 설치 파일 빌드 방법

### 1. 의존성 설치
```bash
npm install
```

### 2. 데스크톱 앱 개발 모드 실행 (Electron)
```bash
npm run electron:dev
```

### 3. 브라우저 미리보기 모드 실행 (Vite)
```bash
npm run dev
```

### 4. PC 설치 파일 빌드 (.exe / .dmg / .AppImage)
```bash
# Windows 설치 파일 (.exe NSIS)
npm run dist:win

# macOS 설치 파일 (.dmg)
npm run dist:mac

# Linux 실행 파일 (.AppImage)
npm run dist:linux
```
빌드된 설치 파일은 `release/` 폴더에 생성됩니다.

## 기본 조작키

| 모드 | 조작키 |
| --- | --- |
| **4B (4키)** | `D` `F` `J` `K` |
| **6B (6키)** | `S` `D` `F` `J` `K` `L` |
| **배속 조절 (인게임)** | `1` / `2` 또는 `↓` / `↑` |
| **수동 FEVER** | `Space` |
| **일시정지** | `ESC` |
