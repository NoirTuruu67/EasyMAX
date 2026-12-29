<a href="https://noirturuu67.github.io/EasyMAX/"><picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/social.jpg">
  <img alt="EasyMAX — Чиний анимэ. Нэг дор. 24 секундын танилцуулга үзэх" src="./media/launch.webp" width="100%">
</picture></a>

<p align="center">
  <a href="https://raw.githubusercontent.com/NoirTuruu67/EasyMAX/main/animax-player.user.js"><b>EasyMAX суулгах</b></a>　 ·
  <a href="https://noirturuu67.github.io/EasyMAX/"><b>▶ Танилцуулга үзэх</b>  0:24</a>　 ·
  <a href="./guide/README.md">Монгол заавар</a>
</p>

**EasyMAX** бол [Playmax](https://playmax.mn/#/anime) болон [Animax](https://animax.mn/) дээр ажилладаг Tampermonkey скрипт. Анимэгээ нэрээр нь хайж, ангиа сонгоод, дараа нь яг зогссон хэсгээсээ үргэлжлүүлээрэй.

<a id="install"></a>

## Суулгах

1. Chrome дээр [Tampermonkey](https://www.tampermonkey.net/) суулгана. `chrome://extensions/` дотроос **Tampermonkey → Details → Allow User Scripts** тохиргоог асаана.
2. [**EasyMAX v7.0.0 суулгах**](https://raw.githubusercontent.com/NoirTuruu67/EasyMAX/main/animax-player.user.js) дээр дараад Tampermonkey дотор **Install** сонгоно. Зөвхөн код харагдвал [гараар суулгах зааврыг](./guide/README.md#install) дагаарай.
3. [Playmax](https://playmax.mn/#/anime) эсвэл [Animax](https://animax.mn/) хуудсаа шинэчилж, баруун доорх **EasyMAX** товчийг дарна. Мөн <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>E</kbd> дарж нээж болно.

> **Өмнө нь суулгасан бол** Tampermonkey дээрх EasyMAX-аа шинэчилнэ. Хуучин хувилбараа давхар ажиллуулах, сангаа цэвэрлэх шаардлагагүй.

## Анхны ангиа үзэх

**Playmax дээр** нэвтэрч, EasyMAX дотор **Playmax → Бүгдийг синк хийх** дарна. Нэрээр нь хайж, постер дээр дарж тоглуулна. Тодорхой анги үзэх бол постерын доорх **Ангиуд** товчийг сонгоно.

**Миний сан** хэсэгт <kbd>/</kbd> дарж `#12` гэж бичвэл бүх цувралын 12-р анги гарна. Цувралын нэрийг урд нь нэмээд илэрцээ нарийсгаарай. Ганц анги үлдвэл <kbd>Enter</kbd> дарж тоглуулна.

[![Миний сан дотор үзсэн явц, ангийн дугаар, үргэлжлүүлэх товч харагдана.](./media/library.webp)](./guide/README.md#search)

**Animax дээр** болон өөрийн сан үүсгэхдээ **Анги нэмэх** хэсэгт JSON файл чирж эсвэл мэдээллээ хуулж оруулна. [Жишээ болон файлын бүтэц](./guide/README.md#import)

## Тоглож байх үед

| Товч | Үйлдэл |
| :--- | :--- |
| <kbd>Space</kbd> | Тоглуулах эсвэл түр зогсоох |
| <kbd>←</kbd>　<kbd>→</kbd> | 10 секунд ухрах эсвэл урагшлах |
| <kbd>M</kbd> | Ангийн жагсаалтыг нээх, хаах |
| <kbd>P</kbd>　<kbd>N</kbd> | Санд байгаа өмнөх эсвэл дараагийн ангид шилжих |
| <kbd>S</kbd> | Алгасах товч гарсан үед эхлэл эсвэл төгсгөлийг алгасах |

[Бүх удирдлага](./guide/README.md#keys) · [Сангаа нөөцлөх](./guide/README.md#storage) · [Товч харагдахгүй бол](./guide/README.md#help) · [Хувилбарууд](https://github.com/NoirTuruu67/EasyMAX/releases)

## Мэдээлэл хаана хадгалагдах вэ?

Сан, үзсэн хугацаа тухайн хөтөч дээр сайт тус бүрээр хадгалагдана. Playmax-ийн **Авто JSON** асаалттай үед EasyMAX тухайн табад ирсэн ангийн мэдээллийг таньж санд нэмнэ. Нэг хөтөч дээр Playmax бүртгэлээ сольсон ч **Миний сан** дундынх хэвээр байна. Экспортын файлд түр эрхтэй холбоос агуулагдаж болох тул нийтэд бүү хуваалцаарай.

EasyMAX нь бие даасан төсөл. Сайтын нэвтрэлт, үзэх эрхийн нөхцөл үйлчилнэ. [Алдаа мэдээлэхдээ](https://github.com/NoirTuruu67/EasyMAX/issues/new) хувийн мэдээлэл, видео холбоос, JSON файлаа оруулахгүйгээр ямар үйлдэл дээр алдаа гарсныг бичээрэй.
