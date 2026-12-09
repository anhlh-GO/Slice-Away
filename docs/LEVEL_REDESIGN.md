# Slice Away! — Phân tích bộ level gốc & thiết kế bộ level mới

> Bộ gốc **không bị sửa** (`data/levels/*.json`). Bộ mới nằm song song ở `data/levels_new/<file>.json`, cùng tên file,
> cùng ánh xạ slot → file (`order.json`). Vì thế **level N của bản cũ và level N của bản mới luôn là một cặp đối xứng**.
>
> - Chơi bản gốc: `index.html?level=N`
> - Chơi bản mới: `index.html?level=N&set=new` (nhãn trên nền ghi “Level N · NEW”)
> - So sánh cạnh nhau + bảng 350 level + đường cong độ khó: **`compare.html`** (bấm một dòng để mở hai bản cạnh nhau)

---

## 1. Bộ gốc đang vận hành thế nào

### 1.1 Vòng lặp cốt lõi
Obstacle **không cắt được**. Vật phải bị cắt đủ nhỏ để lọt qua khe giữa các obstacle rồi rơi vào máy xay.
Độ khó **không** đến từ số move (move gần như cố định) mà đến từ 3 thứ:

1. **Tỷ lệ kích thước vật / bề rộng khe** → mỗi vật cần bao nhiêu nhát.
2. **Số “buồng” / tầng** → phải giải tuần tự, mảnh của tầng trên lại kẹt ở tầng dưới.
3. **Cơ chế** (kính, kim loại, đinh, snap, bom, băng, bladeproof, nền di chuyển/xoay, bập bênh, bouncer, spawner)
   → đổi cách đọc màn chơi và cách chọn nhát cắt.

### 1.2 Cấu trúc
- 350 slot dùng 347 file (file 323, 325, 336 không dùng; 100, 115, 117 xuất hiện 2 lần).
- Slot 1–100 = file 1–100; slot >100 lấy theo `StageLevels`.
- **Nhịp tag trong mỗi 10 level**: x5 = *Hard*, x9 = *Super hard*, còn lại Normal
  → mỗi chục level có **2 đỉnh căng** (x5, x9) và **một level “thở”** ngay sau mỗi đỉnh (x6, x0/x1).

### 1.3 Số move — không phải đòn bẩy độ khó
| Move | Số level |
|---|---|
| 30 | 132 |
| 35 | 58 |
| 32 | 45 |
| 25 | 15 |
| khác (18–39) | còn lại |

Trung bình theo tag: Normal 31.5 · Hard 31.3 · Super hard 32.4. Move là **ngân sách an toàn** (≈ 2–3× số nhát cần
thực tế), không phải giới hạn chặt. Kết luận: bộ mới **giữ nguyên moveCount từng level**.

### 1.4 Đường cong theo chặng (50 slot)
| Chặng | Move TB | Vật TB (kể cả spawner) | Obstacle TB | Vật/Move | Cơ chế/level | Cơ chế nổi bật |
|---|---|---|---|---|---|---|
| 1–50 | 31.3 | 54 | 6.1 | 1.74 | 0.50 | snap, kính, di chuyển, cong |
| 51–100 | 29.8 | 39 | 8.3 | 1.28 | 0.80 | di chuyển, bập bênh, snap, xoay |
| 101–150 | 32.4 | 45 | 7.1 | 1.38 | 1.56 | cong, di chuyển, bladeproof, đinh |
| 151–200 | 32.6 | 46 | 7.8 | 1.44 | 1.68 | kính, bladeproof, đinh, kim loại |
| 201–250 | 32.1 | 50 | 7.7 | 1.54 | 1.52 | kính, bập bênh, bladeproof, bouncer |
| 251–300 | 31.4 | 60 | 7.6 | 1.92 | 1.74 | kính, snap, bladeproof, băng |
| 301–350 | 31.3 | 60 | 7.5 | 1.96 | 1.98 | spawner, đinh, kính, bouncer |

Đọc đường cong:
- **Mật độ vật** giảm ở 51–100 (lúc dạy cơ chế động: bập bênh, nền xoay) rồi tăng đều đến cuối.
- **Số cơ chế chồng nhau mỗi level** tăng gần tuyến tính 0.5 → 2.0: độ khó về sau đến từ *kết hợp* cơ chế,
  không phải từ ít move hơn.

### 1.5 Lộ trình cơ chế (slot xuất hiện đầu tiên → tutorial)
snap 5 · cong 5 · kính 11 (tut 11) · nền di chuyển 31 (tut 31) · cube 36 · obstacle tự quay 40 · bập bênh 51 (tut 51) ·
bladeproof 59 (tut 59) · thanh xoay 71 (tut 71) · đinh 101 (tut 101) · kim loại 107 (tut 156) · băng 108 (tut 218) ·
spawner 113 (tut 324) · bom 137 (tut 217) · bouncer 180 (tut 242).

Mẫu: mỗi cơ chế mới xuất hiện **một mình** ở level tutorial, sau đó 2–5 level “luyện” cùng cơ chế, rồi mới được ghép với cơ chế cũ.

### 1.6 Các điểm chạm cảm xúc của bộ gốc
1. **Nhát mở màn** – một đống vật dồn ứ, nhát đầu tiên làm cả đống sụp → thoả mãn ngay.
2. **Cổng / nút chặn** – một vật (thường snap) chặn cổ phễu, cắt nó là cả buồng đổ xuống → *payoff* lớn.
3. **Từng tầng sạch** – màn chơi nhiều tầng tạo các mốc tiến độ nhỏ.
4. **Canh thời điểm** – nền di chuyển/xoay: phải chờ khe mở → căng.
5. **Rủi ro** – bom (đỏ sau 2 lần chạm), bladeproof chặn lưỡi, kim loại không cắt được → phải đọc kỹ trước khi cắt.
6. **Dọn mảnh cuối** – vài mảnh nhỏ kẹt ở góc → căng nhẹ trước khi thắng.

### 1.7 Đo bằng bot (baseline)
Bot tham lam (cắt vật lớn nhất trong khung nhìn, thử 6 góc, chọn nhát trúng nhiều diện tích nhất) chơi toàn bộ
350 file gốc trong bản port: **thắng 142/350**, ghi lại số nhát đến 50%/90%/thắng.

Phát hiện phụ: **~50 level gốc tự “rò”** trong bản port (vật rơi vào máy xay khi chưa cắt nhát nào; ví dụ level 53
rò 98%, level 33 rò 36%). Đa số là level dùng route di chuyển nghiêng/vật thả từ trên cao — là sai khác vật lý của
bản port so với game gốc, không phải lỗi dữ liệu. Những level này không dùng làm mốc hiệu chỉnh độ khó.

---

## 2. Nguyên tắc thiết kế bộ mới

### 2.1 Giữ nguyên (để bám chỉ số & curve)
- `moveCount`, tag (Normal/Hard/Super hard), `tutorialKey`, `passPercent`, máy xay.
- **Toàn bộ kho vật phẩm** của level: loại, kích thước, xoay 3D, nhóm vật liệu (kính/kim loại/nặng/nhẹ), màu, băng,
  bom, đinh, snap/snapGroup, hàng đợi spawner.
- **Số lượng mỗi cơ chế**: bập bênh, thanh xoay, obstacle tự quay, route di chuyển, bladeproof, bouncer, cong, cube, spawner.

### 2.2 Làm lại hoàn toàn
- **Toạ độ mọi vật** và **mọi obstacle**.
- **Hình dạng obstacle**: tấm dốc, phễu, cốc có vách, bát cong, chevron, bậc thang, bệ (khía chữ V / cốc / lục giác /
  chữ T), chữ thập quay, thanh trượt.
- **Bố cục**: 1–3 tầng, mỗi tầng một kiểu, khe đặt lại.
- **Trình tự giải**: cổng snap, sàn bằng vật, mái chèo đóng đinh, thanh chắn trượt.

### 2.3 Các kiểu bố cục (archetype)
| Kiểu | Mô tả | Cảm giác |
|---|---|---|
| **Bệ** (`pedestals`) | Mỗi vật lớn trên một bệ nhỏ riêng, xếp lưới/so le | mở, dễ đọc, 1–3 nhát/vật — dùng cho onboarding & level ít vật |
| **Phễu** (`funnel`) | Hai tấm dốc mạnh dồn về 1 khe | dồn ứ → xả |
| **Cốc** (`cups`) | Sàn có khe + vách ngăn chia buồng | giải từng buồng |
| **Bậc thang** (`stairs`) | Khe dồn về một bên, các tầng so le trái/phải | dòng chảy zig-zag |
| **Bát** (`bowls`) | Sàn cong (dùng cho level có obstacle cong) | vật lăn về khe |
| **Phẳng** (`flat`) | Sàn hơi dốc, 2+ khe | đọc nhanh |
| **Chevron** | Mái nhọn giữa các khe | vật chia đôi trái/phải |

Mỗi level chọn kiểu theo tầng (xoay vòng theo seed của file), nên hai level liền nhau hiếm khi giống nhau.

### 2.4 Luật khe — đòn bẩy độ khó chính
`khe = k × bề rộng nhỏ nhất của vật trong tầng` (k ≤ 0.93 để không vật nào tự lọt).

| Vị trí trên đường cong | k |
|---|---|
| slot 1–10 (onboarding) | 0.86 |
| slot 11–30 | 0.80 |
| sau đó | 0.76 → 0.68 (giảm dần theo slot) |
| Hard | −0.07 |
| Super hard | −0.12 |

Vật **to đặt ở tầng trên, nhỏ ở tầng dưới**: mảnh cắt từ tầng trên lọt xuống lại phải qua khe hẹp hơn ở dưới → trình tự
giải từ trên xuống, cắt nhỏ dần, có mốc “sạch tầng”.

### 2.5 Vật cấu trúc (snap / đóng đinh)
- **Cổng**: vật snap hoặc đóng ≥2 đinh vừa khe được đặt *trong* khe. Cắt cổng → cả buồng phía trên đổ xuống (điểm chạm #2).
- **Sàn bằng vật**: khi vật cấu trúc to/nhiều, chính chúng tạo sàn của một tầng (hàng vật, khe giữa các vật).
  Không có vật rời đè lên thì xếp khít thành khối để “đục”. Đã thêm **snap dây chuyền** vào game: cắt vật đỡ thì vật snap
  nằm trên nó rơi theo (trước đây vật snap chỉ rơi khi chính nó bị cắt → khối snap trên cao bị kẹt vĩnh viễn).
- **Mái chèo**: vật đóng 1 đinh treo dưới khe, xoay khi mảnh rơi trúng.

### 2.6 Cơ chế còn lại
- **Bập bênh**: đặt trong buồng, phía trên sàn → nghiêng đổ vật sang sàn (không đổ thẳng vào máy xay).
- **Thanh xoay / chữ thập tự quay / mái chèo**: đặt ngay dưới khe → đánh bật mảnh đang rơi, phải canh nhịp.
- **Route di chuyển** → **thanh chắn trượt** dưới khe: khe lúc mở lúc đóng (canh thời điểm, điểm chạm #4).
- **Bladeproof / bouncer**: gắn lên các tấm sàn (bladeproof ưu tiên tầng trên để chặn nhát cắt xuyên tầng).
- **Kim loại, kính, băng, bom**: giữ trong kho vật; kim loại đặt ở tầng trên.
- **Spawner**: giữ nguyên ống + hàng đợi, đặt lại vị trí x trên một buồng.

---

## 3. Quy trình sinh & kiểm định (tự động, lặp lại được)

```
tools/leveldesign/
  metrics.py   chỉ số từng level gốc        -> data/levels_meta.json
  gen.py       sinh 5 biến thể / level       -> tools/leveldesign/out/raw/<file>_<v>.json
  harness.js   chạy trong trang game: bake + bot + chọn biến thể -> data/levels_new/<file>.json
  sink.mjs     server ghi file cục bộ (chỉ dùng khi sinh)
  compare.py   gộp số liệu cho trang so sánh -> data/levels_compare.json
```

1. **Sinh**: 5 biến thể / file — (k, +1 tầng, +khe): mặc định, dễ hơn, khó hơn, thêm tầng, dễ nhất.
2. **Bake**: cho level rơi ổn định 5 giây không cắt, lưu vị trí + góc nghỉ thật của từng vật (trường mới `angle`
   — game gốc bỏ qua) → vào level là đứng yên, không giật/nảy.
3. **Kiểm tra**: rò (tiến độ tăng khi chưa cắt) = 0, không mất vật, không vật nào kẹt ngoài khung nhìn.
4. **Bot chơi** biến thể và so với bot chơi bản gốc cùng file: cùng thắng/thua, số nhát gần nhau.
   Bắt đầu từ biến thể mặc định; quá khó → thử các biến thể dễ, quá dễ → thử biến thể khó; dừng khi khớp.
5. Ghi biến thể tốt nhất vào `data/levels_new/<file>.json` (trường `design` ghi kiểu tầng, khe, biến thể).

Sinh lại toàn bộ:
```
cd tools/leveldesign
python gen.py
node sink.mjs            # cửa sổ khác
# mở game, console:  const H = await import('/tools/leveldesign/harness.js');
#                    await H.pick({ files:[...], base: await (await fetch('tools/leveldesign/out/base.json')).json() })
python compare.py
```

---

## 4. Kết quả

Đo bằng bot tham lam (harness.js) trên cả 350 slot, cùng điều kiện cho bản gốc và bản mới. Bot chỉ là thước đo tương đối: nó thua 59% level gốc, nên con số tuyệt đối không phải tỉ lệ thắng của người chơi.

| Chỉ số | Bản gốc | Bản mới |
|---|---|---|
| Bot thắng | 143 / 350 | 78 / 350 |
| Khi thua: tỉ lệ diện tích đã dọn (trung vị) | 0.62 | 0.64 |
| Khi thua: dọn ≥ 90% | 52 | 57 |
| Rò vật (leak > 5%) | ~54 (lỗi port) | 18 |

Theo dải slot (số move bot cần để thắng, trung vị):

| Dải | Thắng gốc | Thắng mới | Move gốc | Move mới |
|---|---|---|---|---|
| 1–30 | 21 | 14 | 17 | 12 |
| 31–100 | 42 | 26 | 21.5 | 17 |
| 101–200 | 33 | 17 | 23 | 24 |
| 201–350 | 47 | 21 | 24 | 21 |

Nhận xét:
- Bản mới **khó hơn rõ** theo bot (thắng ít hơn ~45%), nhưng khi thua thì mức dọn được tương đương bản gốc → độ khó tăng nằm ở "mảnh cuối", đúng kiểu cảm giác "suýt được" (near-miss), không phải bế tắc.
- Ở 53 level cả hai bản đều được bot thắng: chênh move trung vị −1; 23 level lệch ≤ 6 move.
- Biến thể được chọn: v0 143, v4 72, v1 69, v3 36, v2 30.
- **Ngoại lệ quá dễ** (bot thắng ≤ 2 move): slot 23, 35, 80, 150, 161, 291 → cần chọn lại biến thể hoặc chỉnh tay.
- Ngoại lệ lệch nhiều (gốc → mới): 161 (36→2), 253 (30→3), 107 (31→7), 150 (24→1), 35 (21→1), 23 (19→1), 201 (24→6), 63 (22→5).
- 18 level mới có rò vật > 5% → cần xem lại vị trí khe/ống trượt.
- Dữ liệu từng level: `data/levels_compare.json`, xem trực quan tại `compare.html`.

---

## 5. Giới hạn & việc nên làm tiếp
- Bot là người chơi tham lam, không “nghĩ trước”: số liệu dùng để so **hình dạng đường cong** giữa hai bản, không thay
  được playtest người thật. Level bladeproof/bom bot chơi kém ở **cả hai bản**.
- Bố cục sinh theo luật → nên playtest các mốc cảm xúc chính (tutorial, mỗi level x5/x9) và tinh chỉnh tay.
- ~50 level gốc rò trong bản port là sai khác vật lý của port (route/thả từ trên cao), nên kiểm tra riêng nếu muốn
  bản gốc trong port giống game gốc 100%.

## 6. Sửa cơ chế vật phẩm

- **Thủy tinh** (itemGroup 3): chạm dao là vỡ toàn bộ (đúng câu hướng dẫn "Hit the Glass with your blade to break it!"), vẫn vỡ khi va đập mạnh như trước.
- **Kim loại** (itemGroup 4): không cắt được và **chặn lưỡi dao** tại điểm chạm, giống tường chống cắt.

## 7. 30 level đầu thiết kế tay (v3)

- Script: `tools/leveldesign/early30.py` → `out/early/<n>.json` → bake + bot trong harness → `data/levels_new/1..30.json`
  (bản sinh tự động cũ vẫn giữ ở `out/gen_backup/`). Bản gốc `data/levels` không đổi.
- Mỗi slot giữ nguyên bộ vật phẩm của level gốc (loại quả, scale, màu, thủy tinh/gắn chặt), số lượt, tutorial và tag
  Hard (5/15/25) / Super hard (9/19/29); chỉ bố cục là mới.
- Ngôn ngữ hình học giống game gốc: bệ vuông nhỏ, mũi nhọn, kim cương, chốt tròn, rổ chữ V, mái nhà, vòng cung, thanh
  chéo — xếp **đối xứng** (4, 6, 13, 17, 19, 27), **zigzag** (2, 11, 23, 25) hoặc **có mục đích** (cổ chai 14, vòng kín 9,
  chữ X ôm dưa 24, phễu bịt cam 30).
- Mỗi level có 1 **vật mục tiêu** (`design.target`), khe quan trọng được tính theo bề ngang thật của nó
  (ví dụ level 3: khe = 0.7 ngôi sao; level 24: khe = 0.5 quả dưa hấu → phải chẻ đúng giữa).
- Bot tham lam thắng cả 30/30 (lượt dùng / tổng): 1: 11/30 · 5 (Hard): 11/28 · 9 (Super hard): 22/30 ·
  15 (Hard): 21/30 · 19 (Super hard): 20/30 · 25 (Hard): 18/30 · 29 (Super hard): 26/32. Kết quả bot có dao động
  giữa các lần chạy; mốc khó nên được playtest bằng người.

## 8. Trọng lực cho vật gắn chặt (snap)

- Trước: vật gắn chặt chỉ rơi khi vật ngay bên dưới nó bị cắt; vật lơ lửng chéo (không có gì đỡ) vẫn đứng yên.
- Nay (`game.js`: `initSnapSupport`, `settleSnaps`): vật gắn chặt chỉ đứng yên khi **có thứ đỡ ngay bên dưới** — một
  obstacle, hoặc một vật gắn chặt khác cũng đang được đỡ (chồng lên theo trục x; hàng xóm chéo không tính). Mỗi lần có vật
  được nhả/cắt/vỡ, mọi vật mất đường đỡ đều rơi cùng lúc, kèm 1 chút lệch ngẫu nhiên để không thăng bằng trên mũi nhọn.
- Vật được thiết kế lơ lửng từ đầu (không có gì bên dưới, hoặc chạy theo route) là "neo": giữ nguyên trạng thái mở màn
  của mọi level, kể cả bộ gốc.
- Level 12 làm lại: 5 cột x 4 ô đứng trên 5 mũi nhọn, đáy là rổ chữ W khe nửa quả cam. Level 8, 22, 23, 27 thêm/nới rổ hứng
  để cấu trúc gắn chặt sập xuống vẫn phải băm tiếp.

## 9. Bỏ kiểu level nhiều tầng (giải xong tầng này lại tới tầng khác)

- Theo cách game gốc xếp: mỗi level là **1 khối vật liền**, nằm trên **1 lớp đỡ duy nhất** (bệ nhỏ, mũi nhọn, kim cương,
  chốt tròn, nêm nhô ra từ tường, rổ chữ V ôm sát khối); bên dưới lớp đỡ để trống thẳng xuống máy xay.
- Không còn rổ hứng đặt dưới khối, kệ chồng kệ hay bậc thang. Đã làm lại 16 level: 4, 5, 6, 8, 11, 12, 17, 18, 20, 21,
  22, 23, 25, 27, 28, 29. Thêm kiểu obstacle "nêm tường" (tam giác nhô ra từ tường, mặt trên phẳng) như game gốc.
- Độ khó đến từ khe giữa các vật đỡ so với bề ngang vật mục tiêu (vd. level 29: kim tự tháp ngược nằm gọn trong phễu
  chữ V ôm sát, khe đáy 0.7; level 28: mỗi quả cầu khổng lồ nằm trong nôi 2 chốt khe bằng nửa quả).
- Bot thắng 30/30. Mốc khó: 5 Hard 18/28 · 9 Super hard 30/30 · 15 Hard 22/30 · 19 Super hard 22/30 · 25 Hard 30/30 ·
  29 Super hard 26/32 (9 và 25 bot thắng sát nút ở lượt cuối).
