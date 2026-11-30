# Gói ảnh (art pack): cách làm ảnh cho game

Tài liệu này dành cho người làm ảnh (họa sĩ, hoặc người dùng công cụ AI tạo ảnh). Bạn **không cần biết lập trình**: chỉ cần làm ảnh đúng kích thước, đặt đúng tên thư mục và viết một tệp `manifest.json` nhỏ. Game sẽ tự co giãn, xoay và chạy hoạt ảnh. Nếu thiếu ảnh hoặc ảnh lỗi, game tự dùng ảnh tạm do code vẽ, nên **không bao giờ hỏng vì thiếu ảnh**.

## 1. Khái niệm

Một **gói** là một thư mục:

```
apps/web/public/art/<loại>/<id>/
  manifest.json     (bắt buộc: mô tả ảnh)
  sheet.png         (ảnh: nhiều khung xếp thành lưới)
```

- `<loại>` là một trong: `biome` (phong cảnh), `hero` (nhân vật), `family` (họ quái), `base` (căn cứ), `weapon` (súng cầm tay), `pickup` (vật phẩm), `fx` (hiệu ứng).
- `<id>` chỉ gồm chữ thường, số và dấu gạch ngang, dài tối đa 30 ký tự (ví dụ `scout`, `ice-base`, `grunt-test`).
- Một gói có thể do **code vẽ** (`"source": "procedural"`, không có `sheet.png`) hoặc là **ảnh PNG** (`"source": "png"`). **Gói PNG luôn được ưu tiên** hơn gói do code vẽ cùng loại và cùng id. Gói PNG thiếu hay lỗi thì game dùng gói do code vẽ.

## 2. Quy tắc chung cho mọi ảnh

- Định dạng **PNG, nền trong suốt**. Mỗi tấm tối đa **1,5 MB** (một game dùng tối đa 12 gói, tổng tối đa 6 MB).
- Mọi nhân vật, quái, súng **quay mặt sang phải (+x)** trong ảnh. Game tự xoay theo hướng đi hoặc hướng ngắm.
- Nhìn **từ trên xuống** (pixel art, 2D).
- **Ngoại lệ**: nếu ảnh của bạn là kiểu **3/4, nhân vật đứng thẳng** (như Enter the Gungeon), hãy khai `"view": "side"` trong manifest và đọc **mục 7** ở cuối tài liệu: game sẽ không xoay ảnh mà chỉ lật trái/phải, và tự làm chuyển động cho ảnh chỉ có một khung.
- Các khung xếp thành **lưới đều**, đếm từ trái sang phải rồi từ trên xuống dưới (khung số 0 ở góc trên trái). `frame` là kích thước một khung (px), `columns` là số khung mỗi hàng.
- **`body` (thân)** là kích thước phần "thân thật" trong khung, theo px của ảnh. Game **tự phóng to hay thu nhỏ** ảnh sao cho thân trùng khít với hộp va chạm của game: `tỉ lệ = bán kính va chạm / body.radius` (căn cứ: `BASE_SIZE / body.w`). Nhờ đó ảnh độ phân giải nào cũng khớp, và ảnh được phép **lớn hơn thân** (cánh, súng, tháp, bóng đổ).
- `anchor` (0 đến 1): điểm trong khung được đặt đúng vào tâm thân. Mặc định (0,5; 0,5) là giữa khung.
- Thiếu một hoạt ảnh thì dùng cách dự phòng: `hit` thành nháy trắng 80 ms; `die` thành co nhỏ rồi mờ dần kèm hạt; `attack` dùng `move`; `idle` dùng khung đầu của `move`.

### Bảng hoạt ảnh (tên chuẩn)

Mỗi hoạt ảnh: `{ "frames": [số khung...], "fps": 1 đến 30, "loop": true hoặc false }`.

| Loại | Tên hoạt ảnh |
|---|---|
| `hero` | `idle`, `move`, `shoot`, `hit`, `die` |
| `family` (mỗi loại quái) | `move`, `attack`, `hit`, `die` (tùy chọn `idle`) |
| `base` | `idle`, `hit`, `low` (máu thấp), `destroyed` |
| `weapon` | `idle`, `fire` |
| `pickup` | `idle` |
| `fx` | `muzzle` (tia lửa nòng), `spark` (đạn trúng), `smoke` (khói), `puff` (quái chết), `burst` (boss chết) |

## 3. Từng loại gói cần ảnh gì

### `hero` (nhân vật)

- Khung gợi ý **48×48**, `body.radius` **14** (bằng bán kính va chạm của người chơi, nên không bị co giãn).
- Vẽ **không cầm súng**: súng là gói `weapon` riêng, vẽ chồng lên.
- Số khung gợi ý: `idle` 2, `move` 6, `shoot` 3, `hit` 1, `die` 4.

### `family` (họ quái)

Một họ có đủ **6 loại quái** của game: `runner`, `brute`, `swarmer`, `spitter`, `crusher`, `gunner`. Mỗi loại là **một khối khung riêng** trong cùng một `sheet.png`, nên manifest có mục `kinds`, mỗi loại có `frame`, `columns`, `offset` (vị trí góc trên trái của khối trong ảnh, px), `body.radius`, `anchor`, `animations`.

| Loại | Bán kính va chạm của game (`body.radius` nên đặt bằng số này) | Khung gợi ý |
|---|---|---|
| `runner` | 11 | 36×36 |
| `brute` | 20 | 64×64 |
| `swarmer` | 9 | 28×28 |
| `spitter` | 12 | 40×40 (bắn xa: thêm `muzzle`) |
| `crusher` (boss) | 34 | 112×112 |
| `gunner` (boss) | 30 | 96×96 (bắn xa: thêm `muzzle`) |

- Số khung gợi ý mỗi loại: `move` 4 đến 6, `attack` 2 đến 3, `hit` 1, `die` 3 đến 4.
- `muzzle` `{x, y}` (px trong khung) là chỗ đạn bay ra khỏi quái bắn xa.
- Hai boss phải nhìn **to và nguy hiểm hơn hẳn** quái thường.
- Quái loại nào thiếu trong họ thì dùng bản do code vẽ của họ đó.

### `base` (căn cứ)

- Khung gợi ý **120×120**, thân vuông `body: { "w": 80, "h": 80 }`. Kích thước căn cứ trong game nay là **80** (Stage 6B; trước đó 56) khi nói về gói ảnh: game tự co ảnh cho khớp cạnh căn cứ của từng màn (`tỉ lệ = cạnh căn cứ / body.w`; căn cứ do engine dựng hiện là 72, nên ảnh co còn 90%).
- Căn cứ được phép **nhô lên phía trên** hình vuông (mái, ăng-ten, tháp pháo) **tối đa 24 px** theo thang game. Phần nhô chỉ để nhìn, không chặn gì. Cách làm: đặt hình vuông 56×56 thấp hơn giữa khung và đặt `anchor.y` tương ứng. Gợi ý: hình vuông 80×80 chiếm x 20 đến 100, y 24 đến 104 của khung 120×120, tức `anchor: { "x": 0.5, "y": 0.5333 }`, và `"overhang": 24`.
- Số khung gợi ý: `idle` 2, `hit` 2, `low` 4 (có khói), `destroyed` 1 (đống đổ nát).

### `weapon` (súng cầm tay)

- Khung gợi ý **40×24**, súng chĩa sang phải. `anchor` là **điểm nắm tay** (game đặt điểm này cách tâm nhân vật 10 px về phía trước). `muzzle` `{x, y}` là đầu nòng (px trong khung): tia lửa nòng xuất hiện ở đó.
- `bullet`: kiểu đạn, `{ "style": "dot" | "streak", "color": "#rrggbb" }` (`dot` là chấm sáng, `streak` là vệt dài cho đạn xuyên).
- Có đủ 5 súng của game: `pistol`, `rapid`, `heavy`, `shotgun`, `piercing`. Hoạt ảnh `idle` 1 khung, `fire` 2 đến 3 khung.
- **Biểu tượng súng** (thanh súng ở dưới sân hiện một hình nhỏ của từng súng): thêm `"icon": <số khung>` vào manifest, chỉ khung nào dùng làm biểu tượng (không có thì dùng khung đầu của `idle`). Ô trên thanh là 40×40 px, hình được thu nhỏ vừa 32×24; kích thước gợi ý cho một biểu tượng riêng là **32×32**. Gói do code vẽ cho đủ 5 súng đều có `icon`.

### `biome` (phong cảnh)

Không có hoạt ảnh. Manifest có:
- `tiles`: ô nền **64×64**, `count` biến thể xếp thành một hàng bắt đầu từ `offset`. Các ô phải **ghép liền không thấy mép** khi đặt cạnh nhau theo thứ tự bất kỳ (game chọn biến thể theo hạt giống của màn).
- `wall`: một vùng `{x, y, w, h}` trong ảnh làm **kết cấu tường lát được** (ghép lặp lại theo cả hai chiều). Game vẽ bóng đổ lệch 4 px dưới tường.
- `props`: danh sách vật trang trí nhỏ, mỗi cái một hình chữ nhật `{x, y, w, h}` trong ảnh (khoảng 16 đến 40 px). Game rải khoảng 25 đến 40 cái, cách vật cản, căn cứ, người chơi và điểm sinh quái ít nhất 24 px, nằm dưới mọi thứ và không chặn gì.
- `ambient`: hạt trong không khí, một trong `none`, `snow`, `dust`, `fireflies`, `sparks`.

Mọi phong cảnh (cả gói do code vẽ) được game vẽ thêm **mặt trước của tường** (mục 7.4). Có 8 phong cảnh, id trùng với `theme` của màn: `zombie-city` (phố đổ nát), `alien-lab` (phòng thí nghiệm), `dark-forest` (rừng), `desert-ruins` (sa mạc), `ice-base` (băng), `neon-arena` (đấu trường neon), `hospital` (bệnh viện), `military-base` (căn cứ quân sự).

### `pickup` và `fx`

Gói cố định: `pickup/health` (hộp máu, khung gợi ý 24×24, `body.radius` 10) và `fx/basic` (hiệu ứng, khung gợi ý 32×32, các hoạt ảnh ở bảng trên).

## 4. Ví dụ `manifest.json`

### Một nhân vật (PNG)

```json
{
  "version": 1,
  "kind": "hero",
  "id": "grunt-test",
  "source": "png",
  "license": "CC0",
  "author": "Tên người vẽ",
  "origin": "https://nơi-lấy-ảnh (có thể để trống nếu tự vẽ)",
  "sheet": "sheet.png",
  "frame": { "w": 48, "h": 48 },
  "columns": 8,
  "body": { "radius": 14 },
  "anchor": { "x": 0.5, "y": 0.5 },
  "animations": {
    "idle":  { "frames": [0],          "fps": 1,  "loop": true },
    "move":  { "frames": [1, 2, 3, 4], "fps": 10, "loop": true },
    "shoot": { "frames": [5, 0],       "fps": 14, "loop": false },
    "hit":   { "frames": [6],          "fps": 10, "loop": false },
    "die":   { "frames": [7],          "fps": 6,  "loop": false }
  }
}
```

### Một họ quái (rút gọn: hai loại; thực tế phải đủ sáu)

```json
{
  "version": 1,
  "kind": "family",
  "id": "bug-hd",
  "source": "png",
  "license": "CC-BY-4.0",
  "author": "Tên người vẽ",
  "origin": "https://nơi-lấy-ảnh",
  "sheet": "sheet.png",
  "kinds": {
    "runner": {
      "frame": { "w": 36, "h": 36 }, "columns": 6, "offset": { "x": 0, "y": 0 },
      "body": { "radius": 11 },
      "animations": {
        "move":   { "frames": [0, 1, 2, 3], "fps": 12, "loop": true },
        "attack": { "frames": [4, 5],       "fps": 12, "loop": false },
        "hit":    { "frames": [6],          "fps": 10, "loop": false },
        "die":    { "frames": [7, 8, 9],    "fps": 10, "loop": false }
      }
    },
    "spitter": {
      "frame": { "w": 40, "h": 40 }, "columns": 6, "offset": { "x": 0, "y": 72 },
      "body": { "radius": 12 }, "muzzle": { "x": 36, "y": 20 },
      "animations": {
        "move":   { "frames": [0, 1, 2, 3], "fps": 8,  "loop": true },
        "attack": { "frames": [4, 5],       "fps": 12, "loop": false },
        "hit":    { "frames": [6],          "fps": 10, "loop": false },
        "die":    { "frames": [7, 8, 9],    "fps": 10, "loop": false }
      }
    }
  }
}
```

(`license` là bắt buộc. Cột `offset` của mỗi loại là vị trí khối khung đó trong `sheet.png`.)

## 5. Quy trình thêm một gói

1. Tạo thư mục `apps/web/public/art/<loại>/<id>/` và đặt vào `sheet.png` cùng `manifest.json`.
2. Thêm một dòng vào `apps/web/public/art/index.json`: `{ "kind": "<loại>", "id": "<id>" }`. Có test kiểm tra index khớp thư mục.
3. Nếu gói là lựa chọn mà engine được phép **tự chọn** cho màn mới (nhân vật, họ quái, căn cứ, súng), thêm id vào `LOOK_OPTIONS` trong `apps/api/src/shooter/look.ts`. Phong cảnh không cần bước này (đi theo `theme`). Có test kiểm tra mọi id trong `LOOK_OPTIONS` đều có gói.
4. Xem thử không cần backend: `http://127.0.0.1:5173/?shooter=art-showcase&hero=<id>&family=<id>&base=<id>&weapon=<id>&biome=<id>` (thêm `&boss=crusher` hoặc `&boss=gunner` để xem boss, `&stress=120` để xem 120 quái). Giá trị lạ bị bỏ qua. Gói thử kiểu 3/4: `?shooter=art-side-test` (mục 7.7).
5. Không cần sửa code của game, không cần sửa `packages/contracts`.

Ghi chú: gói PNG thật được trang web đọc rồi gửi vào khung game dưới dạng dữ liệu nhúng (`data:image/png;base64,...`), vì khung game bị cách ly và **không được tải ảnh theo địa chỉ** (chính sách bảo mật CSP không đổi). Mỗi lần mở màn, trang chỉ tải các gói PNG mà màn đó cần, trong tối đa 4 giây, không thử lại.

## 6. Giấy phép chấp nhận được

| Giấy phép | Dùng được? | Ghi chú |
|---|---|---|
| `CC0` (phạm vi công cộng) | Có | Không cần ghi nguồn, nhưng vẫn điền `author` và `origin` nếu biết. |
| `CC-BY-4.0` | Có | **Phải ghi nguồn**: điền đúng `author` và `origin` trong manifest. |
| `own` (tự vẽ) | Có | Ảnh do chính dự án vẽ hoặc tạo; ghi tên người vẽ vào `author`. |
| `procedural` | Có | Ảnh do code tạo ra (như gói thử `grunt-test`). |
| `CC-BY-SA`, `GPL`, "chỉ dùng phi thương mại", "không rõ" | **Không** | Ràng buộc quá nặng hoặc không rõ: không thêm vào repo. |

Mỗi gói PNG phải có `license` (chuỗi bắt buộc). Không đưa ảnh có thương hiệu hay nhân vật của người khác vào.

## 7. Chế độ vẽ 3/4: nhân vật đứng thẳng (`"view": "side"`)

Từ Stage 5C, mỗi gói có thêm một cách vẽ thứ hai, dành cho ảnh kiểu **3/4 như game Enter the Gungeon**: nhân vật, quái, căn cứ **đứng thẳng**, nhìn từ phía trước và hơi từ trên cao. Cách cũ (ảnh nhìn thẳng từ trên xuống, game xoay ảnh theo hướng đi) vẫn là mặc định và **không thay đổi gì**: gói nào không ghi `view` thì vẫn chạy y như trước. Mỗi gói chọn cách vẽ riêng, nên trong cùng một màn có thể **trộn**: ví dụ họ quái `mutant` bằng ảnh 3/4, còn họ `bug` vẫn vẽ bằng code nhìn từ trên xuống.

Ảnh do công cụ AI tạo ra thường **chỉ có một khung hình cho mỗi nhân vật**. Không sao: ở chế độ này game **tự làm chuyển động** (nhún khi chạy, thở khi đứng, giật khi bắn, nháy trắng khi trúng đòn, ngã khi chết). Bạn chỉ cần một ảnh đẹp cho mỗi nhân vật.

### 7.1. Những gì khác so với chế độ cũ

| | Chế độ cũ (`topdown`) | Chế độ 3/4 (`side`) |
|---|---|---|
| Hướng ảnh | Game **xoay** cả ảnh theo hướng đi | Ảnh **không bao giờ xoay**, chỉ **lật trái/phải** |
| Quay mặt | Luôn sang phải (+x) | Tùy ý, nhưng phải **khai** trong `facing` (`"right"` hoặc `"left"`, mặc định `"right"`) |
| Kích thước | `body.radius` (bán kính va chạm) | `body.height`: **chiều cao thấy được** của nhân vật, px của ảnh, từ đỉnh đầu đến gót chân |
| Điểm `anchor` | Tâm thân | **Gót chân** (mặc định `{ "x": 0.5, "y": 0.92 }`). Điểm này trùng với tâm vòng va chạm của game, nên nhân vật mọc **lên phía trên** điểm đó |
| Súng | Đặt trước người 10 px | Tay người (`hand`) cầm đúng điểm nắm súng (`grip`) |
| Thứ tự vẽ | Cố định | Thấp hơn trên màn hình thì **vẽ đè lên** (đi vòng sau cái cây thì bị cây che) |
| Bóng | Có trong ảnh | Game tự vẽ **bóng elip mờ** dưới chân (ảnh **không** cần vẽ bóng) |
| Làm mịn | Điểm ảnh vuông (pixel art) | Lọc mịn khi thu nhỏ |

Hộp va chạm của game **không đổi gì**: hình ảnh chỉ là "áo". Vòng tròn va chạm nằm **dưới chân** nhân vật.

### 7.2. Game tự co ảnh thế nào (bảng `VISUAL_HEIGHT`)

Tỉ lệ vẽ = `VISUAL_HEIGHT[loại] / body.height`. Bảng này nằm trong code (`apps/web/src/game/render/side.ts`, một chỗ duy nhất để chỉnh), đơn vị là px của game:

| Loại | Cao trên màn hình |
|---|---|
| người chơi (`hero`) | 72 |
| `runner` | 56 |
| `swarmer` | 38 |
| `spitter` | 62 |
| `brute` | 92 |
| `gunner` (boss) | 130 |
| `crusher` (boss) | 150 |

Vì vậy ảnh độ phân giải nào cũng được, miễn bạn khai đúng `body.height`. **Lời khuyên**: đừng vẽ ảnh cao hơn khoảng 4 lần chiều cao hiển thị (ví dụ người chơi 72 px thì ảnh cao khoảng 300 px là đủ đẹp); ảnh quá lớn làm tệp nặng (mỗi tấm tối đa 1,5 MB) mà không đẹp hơn.

### 7.3. Các trường mới của manifest (tất cả tùy chọn)

- `view`: `"topdown"` (mặc định) hoặc `"side"`. Dùng cho `hero`, `family`, `base`, `weapon`, `pickup`, `biome`.
- `facing`: `"right"` (mặc định) hoặc `"left"`: ảnh gốc đang nhìn bên nào. Có trên `hero` và trên **từng loại** của `family.kinds` (vì có con nhìn trái, có con nhìn phải). Game lật ngang khi cần nhìn hướng khác.
- `body.height`: xem trên. Với `side`, nhân vật và **mỗi loại quái** bắt buộc có `body.height` (thiếu thì gói bị từ chối và game dùng gói do code vẽ, không hỏng game).
- `anchor`: với `side` là điểm **chân**. Mặc định `{ "x": 0.5, "y": 0.92 }`.
- `hero.hand` `{ "x", "y" }`: điểm bàn tay cầm súng, px trong khung của nhân vật. Với nhân vật **tay buông xuôi** hãy đặt **ngang ngực, hơi trước thân** (mục 7.9). Không khai thì game đoán một chỗ ở ngang ngực, phía trước.
- `hero.fist` `{ "x", "y", "w", "h" }` (mục 7.9): hình chữ nhật trong tấm ảnh chứa nắm tay đeo găng, vẽ đè lên súng ở điểm nắm.
- `rig` (trên `hero`, hoặc trên từng loại quái; mục 7.10): chân "rối" cho ảnh một khung; `false` để tắt.
- `weapon.grip` `{ "x", "y" }`: điểm tay nắm trên khẩu súng, px trong khung súng. **Bắt buộc** với súng `side`. Game đặt `grip` trùng `hand`, xoay súng quanh điểm đó theo hướng ngắm; khi ngắm sang trái thì lật súng theo chiều dọc để không bị lộn ngược. Súng được vẽ **cùng tỉ lệ với nhân vật**, nên hãy vẽ súng cùng độ phân giải với nhân vật.
- `motion` (trên `hero`, hoặc trên từng loại quái): ghi đè chuyển động tự động. `{ "name": "runner" | "brute" | ..., "bob": số px nhún (0 đến 24), "tilt": độ nghiêng (0 đến 30), "rate": nhịp bước (0,25 đến 4) }`. `name` chọn một bộ chuyển động làm sẵn để xuất phát (xem 7.5).
- `base` kiểu `side`: `body: { "w", "h" }` là **hình vuông chiếm chỗ trên mặt đất** (px của khung), khớp với hình vuông va chạm của căn cứ; `anchor` là **tâm hình vuông đó**. Phần tòa nhà **nhô lên trên** hình vuông (mái, ăng-ten) được phép lên tới **60% chiều cao khung**. Game tự co ảnh cho khớp: `tỉ lệ = cạnh căn cứ / body.w`. Hoạt ảnh: chỉ cần `idle` và `destroyed` (một khung đổ nát). Nháy trắng khi trúng đòn, khói bốc từ mái khi máu dưới 30% và bụi, tia lửa khi căn cứ sập đều do game tự làm (khung `hit` và `low` của gói không dùng).
- `biome.tiles.size`: cạnh mỗi ô nền vuông, **32 đến 256** px (mặc định 64). Ô được vẽ đúng cỡ này trên màn.
- `biome.props[].anchorY`: 0 đến 1, chỗ **gốc** của vật trang trí trong hình chữ nhật của nó (0 là mép trên, 1 là mép dưới; mặc định 0,5). Dùng cho cây, đá, thùng kiểu 3/4: người chơi đi **sau** gốc cây thì bị cây che, đi **trước** thì đè lên cây. Vật trang trí vẽ đúng kích thước ảnh (1 px ảnh = 1 px game).
- `offset` của khối khung (họ quái) và của ô nền nay tối đa 4096 (tấm ảnh lớn được phép).

### 7.4. Phong cảnh: tường có khối, ô nền, vật trang trí

- **Tường có mặt trước** (tự động, **mọi** phong cảnh, cả gói do code vẽ): ngay dưới mép dưới của mỗi khối tường game vẽ thêm một dải cao 16 px, tối hơn mặt trên (kết cấu `wall` nhân 0,55) và có viền sáng mảnh phía trên. Nó chỉ để nhìn, không chặn gì; nhân vật đứng phía nam tường vẽ đè lên nó.
- **Ô nền phải ghép liền mép**: mép trái khớp mép phải, mép trên khớp mép dưới (có test đo độ lệch màu mép ô của gói thử). Nếu gói có từ **2 ô trở lên**, game còn **xoay 90° và lật** từng ô theo hạt giống của màn để mặt đất khỏi lặp, nên ô cũng không nên có "hướng sáng" quá rõ. Gói chỉ có 1 ô thì lát thẳng.
- Vật trang trí đặt như cũ (theo hạt giống, cách vật cản, căn cứ, người chơi, điểm sinh quái ít nhất 24 px) nhưng ở gói `side` chúng là các hình riêng, được xếp thứ tự theo chân.

### 7.5. Chuyển động tự động (bảng `MOTION_BY_KIND`)

Mọi chuyển động theo **thời gian thật** (không phụ thuộc nhịp mô phỏng). Bảng nằm trong `apps/web/src/game/render/motion.ts`:

| Loại | Nhún (px) | Nghiêng (độ) | Sải chân (px) | Ghi chú |
|---|---|---|---|---|
| `hero` | 3 | 3 | 30 | giật lùi 2 px khi bắn; ngã rồi nằm lại, hơi mờ |
| `runner` | 6 | 10 | 22 | nhún cao, nghiêng nhiều, bước nhanh |
| `brute` | 3,5 | 2,5 | 46 | nhún chậm, nặng nề |
| `swarmer` | 2 | 5 | 12 | rung nhanh, thấp |
| `spitter` | 3 | 8 | 28 | lắc lư; giật lùi 3 px khi nhổ |
| `crusher` (boss) | 2,5 | 1,5 | 80 | dậm chân (màn hình rung rất nhẹ), lao mạnh 10 px |
| `gunner` (boss) | 2 | 1,5 | 70 | dậm chân, giật lùi 4 px khi bắn |

- **Đi/chạy**: nhún theo `|sin|` của pha bước; pha tăng theo **quãng đường đã đi** (nên chân "khớp" với tốc độ), **đứng yên thì dừng pha**; kèm co giãn (dẹt khi chạm đất, cao khi bật lên) và nghiêng xen kẽ.
- **Đứng yên**: thở (cao ±2% ở 1,2 Hz).
- **Tấn công**: lao 4 đến 6 px về phía mục tiêu rồi lùi, lặp lại khi còn chạm.
- **Trúng đòn**: nháy trắng 80 ms (bóng trắng của chính ảnh) và bị đẩy lùi 3 px.
- **Chết**: ngã ra sau khoảng 85°, chìm và mờ dần trong khoảng 0,45 giây (boss 1 giây, kèm rung và nổ hạt). Gói nào có khung `die` **riêng** (nhiều khung, hoặc khung khác với `idle` và `move`) thì dùng khung đó thay cho cú ngã.
- **Boss**: sắp lao thì phồng và rung nhanh; đang lao thì kéo giãn theo hướng lao và để lại vệt mờ phía sau.
- Người dùng đã bật "giảm chuyển động" của hệ thống: giảm nhún, bớt nghiêng, tắt rung và nháy mạnh; chết chỉ mờ dần trong 0,3 giây.

Gói có khung `hit`, `attack`, `shoot` hoặc `die` riêng (khác `idle` và `move`) thì game dùng các khung đó và **không** tự làm thêm chuyển động tương ứng.

### 7.6. Ví dụ manifest

**Một nhân vật** (một khung, cao 112 px trong ảnh, chân ở `y = 0,92 × 128`):

```json
{
  "version": 1, "kind": "hero", "id": "trooper", "source": "png", "license": "CC0", "author": "Tên người vẽ", "origin": "",
  "sheet": "sheet.png", "view": "side", "facing": "right",
  "frame": { "w": 96, "h": 128 }, "columns": 1,
  "body": { "height": 112 }, "anchor": { "x": 0.5, "y": 0.92 }, "hand": { "x": 70, "y": 70 },
  "animations": {
    "idle": { "frames": [0], "fps": 1, "loop": true },
    "move": { "frames": [0], "fps": 1, "loop": true }
  }
}
```

**Một họ quái, nhiều kiểu trong một tấm ảnh** (rút gọn: hai loại; thực tế đủ sáu). Mỗi loại là một khối có `offset` riêng; `swarmer` trong ảnh nhìn sang **trái** nên khai `facing: "left"`; `spitter` bắn nên có `muzzle` (chỗ đạn bay ra, ở phía nó nhìn):

```json
{
  "version": 1, "kind": "family", "id": "mutant", "source": "png", "license": "CC0", "author": "Tên người vẽ", "origin": "",
  "sheet": "sheet.png", "view": "side",
  "kinds": {
    "runner": {
      "frame": { "w": 72, "h": 112 }, "columns": 1, "offset": { "x": 0, "y": 0 },
      "body": { "height": 100 }, "anchor": { "x": 0.5, "y": 0.92 }, "facing": "right",
      "animations": { "idle": { "frames": [0], "fps": 1, "loop": true }, "move": { "frames": [0], "fps": 1, "loop": true } }
    },
    "spitter": {
      "frame": { "w": 88, "h": 120 }, "columns": 1, "offset": { "x": 0, "y": 112 },
      "body": { "height": 108 }, "anchor": { "x": 0.5, "y": 0.92 }, "facing": "left", "muzzle": { "x": 8, "y": 33 },
      "motion": { "name": "runner", "bob": 4 },
      "animations": { "idle": { "frames": [0], "fps": 1, "loop": true }, "move": { "frames": [0], "fps": 1, "loop": true } }
    }
  }
}
```

**Một căn cứ có `idle` và `destroyed`** (khung 240×240 có 2 khung; hình vuông trên mặt đất 160×160 chiếm y từ 76 đến 236, nên tâm ở `0,65`; phần nhô lên trên là y từ 20 đến 76):

```json
{
  "version": 1, "kind": "base", "id": "bunker", "source": "png", "license": "CC0", "author": "Tên người vẽ", "origin": "",
  "sheet": "sheet.png", "view": "side",
  "frame": { "w": 240, "h": 240 }, "columns": 2,
  "body": { "w": 160, "h": 160 }, "anchor": { "x": 0.5, "y": 0.65 }, "overhang": 56,
  "animations": {
    "idle": { "frames": [0], "fps": 1, "loop": true },
    "destroyed": { "frames": [1], "fps": 1, "loop": false }
  }
}
```

**Một khẩu súng** (nòng chĩa sang phải; tay nắm ở `(24, 30)`, đầu nòng ở `(94, 22)`):

```json
{
  "version": 1, "kind": "weapon", "id": "rifle", "source": "png", "license": "CC0", "author": "Tên người vẽ", "origin": "",
  "sheet": "sheet.png", "view": "side",
  "frame": { "w": 96, "h": 48 }, "columns": 1,
  "grip": { "x": 24, "y": 30 }, "muzzle": { "x": 94, "y": 22 }, "bullet": { "style": "dot", "color": "#ffd24a" }, "icon": 0,
  "animations": { "idle": { "frames": [0], "fps": 1, "loop": true }, "fire": { "frames": [0], "fps": 1, "loop": false } }
}
```

**Một phong cảnh** (2 ô nền 128×128 ghép liền mép, một mẫu tường, ba vật trang trí có gốc):

```json
{
  "version": 1, "kind": "biome", "id": "test-side", "source": "png", "license": "CC0", "author": "Tên người vẽ", "origin": "",
  "sheet": "sheet.png", "view": "side",
  "tiles": { "count": 2, "size": 128, "offset": { "x": 0, "y": 0 } },
  "wall": { "x": 0, "y": 128, "w": 64, "h": 64 },
  "props": [
    { "x": 0, "y": 192, "w": 48, "h": 80, "anchorY": 0.95 },
    { "x": 64, "y": 192, "w": 36, "h": 26, "anchorY": 0.85 }
  ],
  "ambient": "dust"
}
```

### 7.7. Gói thử do code sinh (để thử động cơ, không phải ảnh thật)

`node apps/web/scripts/make-test-art-side.mjs` (chạy trong `apps/web`) sinh năm gói thử, **mỗi nhân vật một khung**: `hero/trooper-test` (một khung, tay buông xuôi, `hand` ngang ngực và có `fist`: thử chân rối), `hero/walker-test` (chu kỳ bước 4 khung), `family/mutant-test` (đủ sáu loại trong **một** tấm ảnh, `swarmer` và `spitter` nhìn trái; `runner`, `brute`, `spitter` có chu kỳ bước 4 khung, ba loại còn lại một khung), `base/bunker-test` (khung `idle` và `destroyed`), `weapon/rifle-test`, `biome/test-side`. Giấy phép `procedural`, tên có chữ `test` nên không lẫn với gói thật. Màn tay `art-side-test` dùng cả năm gói; `art-aim-test` (người chơi bên trái, bãi trống, một điểm xuất hiện bên phải) dùng để thử ngắm.

Xem thử (không cần backend): `http://127.0.0.1:5173/?shooter=art-side-test`, hoặc đổi từng gói bằng `&hero=trooper-test&family=mutant-test&base=bunker-test&weapon=rifle-test&biome=test-side` trên màn khác (ví dụ `art-showcase&stress=120`).

Các tham số chỉ dùng ở trang xem thử (nhà phát triển, **không** có trong app thật):

| Tham số | Tác dụng |
|---|---|
| `&debug=hitbox` | Vẽ chồng **vòng tròn va chạm** của người chơi (xanh lá) và quái (đỏ), **hình vuông va chạm** của căn cứ (xanh lơ), **khung** của vật cản (vàng), **hộp nhìn thấy** của từng quái (hồng, dùng cho ngắm hút) và **đường đạn đã nâng** (vàng, từ mặt đất lên độ cao súng): để kiểm tra chân nhân vật khớp vòng tròn, căn cứ khớp hình vuông, đạn ra từ nòng. Hiện thêm thuộc tính ẩn `data-debug`, và chỉ khi bật: `data-enemy-at` (dạng `loại:x,y;…`, tối đa 40 quái), `data-enemy-hp`, `data-gun-lift`, `data-hero-rig` (chân rối của nhân vật hiện bao nhiêu, 0 đến 1) và `data-hero-frame` (khung ảnh đang hiện) |
| `&herohp=1` | Người chơi chỉ có 1 máu (1 đến 10): xem cảnh ngã nhanh |
| `&basehp=5` | Căn cứ chỉ có 5 máu (5 đến 200): xem căn cứ sập |
| `&boss=crusher` hoặc `gunner` | Thêm boss, mục tiêu là hạ boss |
| `&waves=boss` | Chỉ để lại đợt boss (xem boss một mình) |
| `&stress=120` | 120 quái cùng lúc |
| `&aimtest=runner` | Chỉ **một** quái loại đó (`runner`, `brute`, `swarmer`, `spitter`, `crusher`, `gunner`) xuất hiện lúc 0,6 giây: để thử ngắm (mục 7.8) |
| `&assist=off` | Tắt ngắm hút và việc kéo điểm ngắm xuống: con trỏ là điểm ngắm đúng như trước Stage 5E (để so sánh) |

Thuộc tính ẩn trên `#game-hud`: `data-views` (ví dụ `hero:side;family:side;base:side;weapon:side;biome:side;pickup:topdown`) cho biết gói nào đang được vẽ theo kiểu nào; `data-art-sources` cho biết gói đến từ PNG hay do code vẽ; `data-art-fallbacks` đếm gói bị bỏ.

### 7.8. Ngắm và đạn có độ cao (Stage 5E)

Mô phỏng chỉ có **mặt đất**: vòng va chạm của người chơi và quái nằm **dưới chân**, đạn bay sát đất. Ảnh kiểu 3/4 thì **mọc lên** từ vòng đó (cao 38 đến 150 px), nên người chơi nhắm vào **thân** quái, cao hơn chân 20 đến 60 px. Nếu chỉ lấy vị trí con trỏ làm điểm ngắm, đạn sẽ lướt trên đầu vòng va chạm. Vì vậy khi **cả nhân vật và họ quái đều là `side`**, game làm ba việc (luật mô phỏng không đổi một byte, game chỉ đưa cho nó một điểm ngắm khác):

- **Độ cao súng** `gunLift` = `(anchor.y × frame.h − hand.y) × tỉ lệ nhân vật`, tức khoảng cách từ chân đến bàn tay (px game). Đạn của người chơi được **vẽ nâng lên** `gunLift`, kèm một bóng nhỏ mờ trên mặt đất (elip 6×3 px). Đạn mới ra phải trùng với đầu nòng súng (lệch không quá khoảng 6 px). Muốn đạn ra đúng nòng hơn, hãy đặt `hand` đúng chỗ bàn tay cầm súng.
- **Điểm ngắm**: con trỏ được kéo xuống `gunLift` (con trỏ chỉ vào chỗ nhìn thấy, điểm mặt đất tương ứng thấp hơn).
- **Ngắm hút vào quái**: nếu con trỏ nằm trong **hộp nhìn thấy** của một quái còn sống (rộng `max(bán kính + 6, 0,32 × chiều cao hiển thị)` mỗi bên, từ chiều cao hiển thị phía trên chân đến đáy vòng va chạm), game ngắm thẳng vào **tâm vòng va chạm** của quái đó và vẽ một vòng đỏ mờ quanh chân nó. Nhiều hộp chồng nhau thì chọn quái có chân gần con trỏ nhất theo chiều dọc. (Tắt vòng khi người dùng bật giảm chuyển động.)
- **Đạn của quái** (nhổ axit, súng boss) được vẽ ở độ cao `0,4 × VISUAL_HEIGHT` của quái bắn (22 px nếu không biết ai bắn); **tia lửa khi trúng quái** nâng lên `0,4 × VISUAL_HEIGHT` của quái bị trúng.

Họ quái vẽ từ trên xuống thì nhân vật `side` **không** nâng đạn và không đổi cách ngắm (thế giới lúc đó không có độ cao). Nhân vật vẽ từ trên xuống mà họ quái là `side` vẫn được ngắm hút vào quái (không có `gunLift`).

### 7.9. Tay cầm súng: `hand` và `fist`

Nhân vật trong ảnh AI thường **buông tay xuôi**. Hãy đặt `hand` **ngang ngực, hơi trước thân** (không phải ở hông), vì đó là chỗ súng được giữ và là chỗ đạn bắt đầu. Nếu có thể, vẽ thêm **một nắm tay đeo găng** đã tách nền và khai nó trong `fist`:

```json
"hand": { "x": 66, "y": 62 },
"fist": { "x": 0, "y": 130, "w": 24, "h": 24 }
```

- `fist` là một **hình chữ nhật trong tấm ảnh** (ngoài hay trong lưới khung, không cần là một khung): `x`, `y` từ 0 đến 4096, `w`, `h` từ 4 đến 128. Game cắt nó thành một khung riêng; hình chữ nhật phải nằm trong tấm ảnh (không thì gói bị bỏ và game dùng gói do code vẽ). Không cần thêm tệp ảnh.
- Nắm tay được vẽ **đúng ở điểm nắm của súng** (`grip` của súng trùng `hand` của nhân vật), **trên** súng, cùng tỉ lệ với nhân vật, xoay và lật dọc cùng súng (ngắm sang trái thì lật), **giật theo súng** khi bắn, mờ cùng súng lúc vừa đổi súng và ẩn khi chết. Khi súng ra sau lưng (ngắm lên) thì nắm tay cũng ra sau. Tâm của ảnh nắm tay là chỗ đặt vào `grip`; vẽ nắm tay quay sang phải, như súng.
- Không khai `fist` thì như cũ (chỉ có súng).

### 7.10. Chuyển động đi bộ: ảnh nhiều khung và chân "rối"

Có hai đường, cả hai chạy:

**Nhiều khung ảnh thật** (đường chính về lâu dài). Nếu `move` có nhiều khung (hoặc một khung khác với `idle`), game coi gói **tự có hoạt ảnh đi bộ**:
- khung đổi theo **quãng đường đã đi** (một chu kỳ n khung dài đúng 2 bước), nên chân khớp với mặt đất và nhanh hơn khi chạy nhanh; **đứng yên thì dừng** và hiện khung `idle`;
- **bộ chuyển động tự động nhẹ lại** (nhún, co giãn, nghiêng còn 30%) để không cộng dồn lên chuyển động của chính ảnh; nháy trắng, bóng và lật hướng vẫn đúng theo khung đang hiện;
- **không** dùng chân rối cho gói này.
Gói thử: `hero/walker-test` (khung 0 là đứng, khung 1 đến 4 là chu kỳ bước) và các loại `runner`, `brute`, `spitter` của `family/mutant-test` (khung 0 đứng, 1 đến 4 đi).

**Chân rối cho ảnh một khung** (dùng ngay cho ảnh AI hiện có). Mặc định game tự **cắt ảnh một khung ở hông** thành thân trên và hai chân (không thêm kết cấu, chỉ ba khung cắt của cùng một ảnh), rồi **đung đưa chân** khi đi; đứng yên thì quay lại **một ảnh nguyên vẹn** (hiệu ứng vào ra từ từ trong khoảng 0,12 giây, không bao giờ nhảy). Dùng cho `hero`, `runner`, `brute`, `spitter`, `gunner`, `crusher`; `swarmer` (con bò) không có chân nên chỉ lắc ngang và co giãn mạnh hơn. Thân trên **đè lên** hông, chồng 3 px lên chân, nên không thấy khe. Chết vẫn là cú ngã cả khối; giảm chuyển động của hệ thống thì tắt chân rối.

Muốn chỉnh (hoặc tắt) cho từng nhân vật, khai `rig` trong manifest của `hero`, hoặc trong **từng loại** của `family.kinds`:

```json
"rig": { "waist": 70, "split": 48, "swing": 14, "lift": 3, "bob": 3 }
```

| Trường | Ý nghĩa |
|---|---|
| `waist` | **bắt buộc** nếu có `rig`: y (px của khung) của đường hông; nằm trong khung. Mặc định (không khai `rig`) là 55% chiều cao nhìn thấy tính từ đỉnh đầu |
| `split` | x của đường chia hai chân (mặc định giữa khung). Mỗi chân xoay quanh **giữa chiều rộng chân, ở đường hông** |
| `swing` | góc đung đưa tối đa của mỗi chân, độ (0 đến 30; mặc định 14) |
| `lift` | độ nhấc chân, px game (0 đến 10; mặc định 3) |
| `bob` | độ nhún cả người, px game (0 đến 10; mặc định theo bảng ở 7.5) |

`"rig": false` tắt chân rối cho nhân vật hay loại đó (dùng khi ảnh nhìn xấu lúc bị tách, ví dụ hai chân dính nhau): khi đó nó chỉ nhún và nghiêng như ở 7.5. **Lời khuyên cho họa sĩ**: để hai chân **tách rời nhau** ở dưới hông (có một khe nhỏ ở giữa), hai tay buông xuống ngoài hai chân, và đặt `waist` ngay trên chỗ hai chân bắt đầu. Bàn chân chạm đất nâng lên 3 px trong nửa bước đưa chân về trước.

**Hai thứ nhỏ làm thêm** (tắt khi giảm chuyển động): mỗi lần bàn chân chạm đất, một đám bụi nhỏ bốc lên ở chân (người chơi, `brute`, `crusher`, `gunner`; tối đa 1 lần mỗi 140 ms mỗi nhân vật), và thân nghiêng nhẹ (tối đa 4 độ) về **phía đang đi**, không chỉ theo nhịp bước.
