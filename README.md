# 이현

이현과 메신저처럼 대화하는 개인 웹앱이에요.

- 사이트: https://kimmilky.github.io/cat/
- 대화 · 설정 · 사진은 `data/` 아래에 전부 암호화(AES-256-GCM)되어 저장돼요. 열쇠가 없으면 아무도 읽을 수 없어요.
- 답장은 GitHub Actions(`.github/workflows/ai.yml`)가 Gemini를 불러서 만들어요. 보통 20초~1분 걸려요.

필요한 Secret (Settings → Secrets and variables → Actions)

| 이름 | 값 |
| --- | --- |
| `GEMINI_API_KEY` | Google AI Studio에서 받은 키 |
| `GEMINI_API_KEY_2` ~ `_4` | (선택) 한도가 찼을 때 차례로 쓸 키 |
| `VAULT_KEY` | 사이트 처음 설치할 때 만든 열쇠 |
