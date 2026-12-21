import type { FloorZone, MerchProduct, StoreEvent, StoreStory, ZoneKey } from "./types";

export const ZONES: Record<ZoneKey, FloorZone> = {
  A: {
    key: "A",
    tabLabel: "Tầng 1",
    name: "Tầng 1 · Không gian chính",
    img: "/images/floorplans/floorplan-zone-a.jpg",
    description: "Quầy bar trung tâm, bàn dài 8 ghế, booth cửa kính và góc riêng yên tĩnh.",
    spots: [
      { id: "A1", x: 19.3, y: 56.8, cap: "2 khách", note: "Góc tường yên tĩnh", reservedAt: [] },
      { id: "A2", x: 34.4, y: 57.2, cap: "8 khách", note: "Bàn dài nhóm", reservedAt: ["19:00"] },
      { id: "A3", x: 29.8, y: 42.3, cap: "2 khách", note: "Gần cầu thang", reservedAt: [] },
      { id: "A4", x: 39.2, y: 42.3, cap: "2 khách", note: "Gần quầy bar", reservedAt: [] },
      { id: "A5", x: 26.8, y: 74.0, cap: "2 khách", note: "Booth cửa kính", reservedAt: [] },
      { id: "A6", x: 38.0, y: 74.0, cap: "2 khách", note: "Booth cửa kính", reservedAt: ["18:30"] },
      { id: "A7", x: 53.7, y: 57.1, cap: "4 khách", note: "Trung tâm quán", reservedAt: [] },
      { id: "A8", x: 64.5, y: 57.1, cap: "4 khách", note: "Trung tâm quán", reservedAt: [] },
      { id: "A9", x: 54.4, y: 69.5, cap: "2 khách", note: "Gần lối đi", reservedAt: [] },
      { id: "A10", x: 63.7, y: 69.5, cap: "2 khách", note: "Gần lối đi", reservedAt: [] },
      { id: "A11", x: 78.6, y: 49.0, cap: "4 khách", note: "Góc riêng cửa sổ", reservedAt: ["20:00"] },
      { id: "A12", x: 78.6, y: 61.9, cap: "4 khách", note: "Góc riêng cửa sổ", reservedAt: [] },
    ],
  },
  B: {
    key: "B",
    tabLabel: "Tầng 2",
    name: "Tầng 2 · Cửa sổ & Lounge",
    img: "/images/floorplans/floorplan-zone-b.jpg",
    description: "Cửa kính toàn cảnh, 3 booth sofa cong, góc đọc sách kệ gỗ và bàn họp nhóm.",
    spots: [
      { id: "B1", x: 47.6, y: 25.8, cap: "2 khách", note: "Cửa kính trên", reservedAt: [] },
      { id: "B2", x: 57.8, y: 25.8, cap: "2 khách", note: "Cửa kính trên", reservedAt: ["19:30"] },
      { id: "B3", x: 23.8, y: 59.0, cap: "2 khách", note: "Cửa kính trái", reservedAt: [] },
      { id: "B4", x: 23.8, y: 72.1, cap: "2 khách", note: "Cửa kính trái", reservedAt: [] },
      { id: "B5", x: 50.6, y: 44.3, cap: "4 khách", note: "Sofa cong trung tâm", reservedAt: ["20:00"] },
      { id: "B6", x: 59.3, y: 44.8, cap: "2 khách", note: "Góc vách riêng", reservedAt: [] },
      { id: "B7", x: 71.1, y: 38.5, cap: "2 khách", note: "Góc đọc sách", reservedAt: [] },
      { id: "B8", x: 38.0, y: 71.2, cap: "4 khách", note: "Booth sofa trái", reservedAt: [] },
      { id: "B9", x: 49.3, y: 71.2, cap: "4 khách", note: "Booth sofa phải", reservedAt: [] },
      { id: "B10", x: 68.8, y: 70.6, cap: "8 khách", note: "Bàn họp nhóm", reservedAt: ["18:30"] },
    ],
  },
  C: {
    key: "C",
    tabLabel: "Sân thượng",
    name: "Sân thượng · Ngoài trời",
    img: "/images/floorplans/floorplan-zone-c.jpg",
    description: "Quầy bar acoustic, giàn gỗ pergola, đèn dây ấm và 2 bộ sofa chữ L ngoài trời.",
    spots: [
      { id: "C1", x: 41.2, y: 30.8, cap: "4 khách", note: "Quầy bar acoustic", reservedAt: [] },
      { id: "C2", x: 27.6, y: 69.0, cap: "4 khách", note: "Sân đá cạnh cây", reservedAt: [] },
      { id: "C3", x: 42.3, y: 69.0, cap: "4 khách", note: "Sân đá đèn dây", reservedAt: ["19:30"] },
      { id: "C4", x: 60.5, y: 54.0, cap: "6 khách", note: "Bàn tròn dưới giàn gỗ", reservedAt: [] },
      { id: "C5", x: 74.0, y: 33.4, cap: "6 khách", note: "Sofa chữ L trên", reservedAt: ["20:00"] },
      { id: "C6", x: 74.0, y: 72.2, cap: "6 khách", note: "Sofa chữ L dưới", reservedAt: [] },
    ],
  },
};

export const STORE_STORIES: StoreStory[] = [
  {
    id: "st1",
    num: "01",
    tag: "Không gian · Kiến trúc",
    title: "Thiết kế để ánh sáng dẫn lối cảm xúc",
    excerpt:
      "Từ mặt kính lớn đón nắng sáng ở mặt tiền đến mảng tường vôi ấm và sân thượng rợp cây phía sau, Aurora bố trí khoảng cách bàn rộng rãi để bạn có thể làm việc tập trung, đọc sách hoặc trò chuyện thật thoải mái.",
    img: "https://images.unsplash.com/photo-1554118811-1e0d58224f24?auto=format&fit=crop&w=1200&q=85",
    href: "/dat-ban",
    ctaLabel: "Xem sơ đồ bàn trực quan →",
    featured: true,
  },
  {
    id: "st2",
    num: "02",
    tag: "Roastery",
    title: "Hành trình hạt Arabica Cầu Đất",
    excerpt:
      "Hợp tác trực tiếp cùng nông trại nhỏ tại độ cao 1.500m, thu hái trái chín và rang mộc theo mẻ nhỏ mỗi tuần để giữ trọn hương hoa quả và vị ngọt hậu.",
    img: "https://images.unsplash.com/photo-1447933601403-0c6688de566e?auto=format&fit=crop&w=900&q=85",
  },
  {
    id: "st3",
    num: "03",
    tag: "Craft",
    title: "Ly gốm nung tay & vật dụng mộc",
    excerpt:
      "Mỗi chiếc ly tại quán được chuốt thủ công phủ men lì ở nhiệt độ 1.250°C — dày dặn, giữ nhiệt tốt và mang lại cảm giác gần gũi trong từng ngụm cà phê.",
    img: "https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?auto=format&fit=crop&w=900&q=85",
  },
  {
    id: "st4",
    num: "04",
    tag: "Community",
    title: "Nhịp sống chậm & đêm Acoustic",
    excerpt:
      "Khi phố lên đèn, Aurora chuyển mình thành không gian lounge ấm cúng với những buổi nhạc mộc cuối tuần và workshop pha chế cho người yêu cà phê.",
    img: "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?auto=format&fit=crop&w=900&q=85",
  },
];

export const MERCH_PRODUCTS: MerchProduct[] = [
  {
    id: "p1",
    slug: "arabica-cau-dat-500g",
    cat: "coffee",
    catLabel: "Cà phê rang mộc",
    num: "01",
    name: "Arabica Cầu Đất 500g",
    price: 250000,
    stock: 18,
    rating: 4.9,
    variants: ["Nguyên hạt", "Xay phin", "Pour-Over"],
    img: "https://images.unsplash.com/photo-1559056199-641a0ac8b55e?auto=format&fit=crop&w=900&q=85",
    gallery: [
      "https://images.unsplash.com/photo-1559056199-641a0ac8b55e?auto=format&fit=crop&w=1200&q=85",
      "https://images.unsplash.com/photo-1447933601403-0c6688de566e?auto=format&fit=crop&w=1200&q=85",
      "https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?auto=format&fit=crop&w=1200&q=85",
    ],
    desc: "Rang mộc vừa (Medium Roast), hương hoa quả nhẹ và hậu vị ngọt thanh đặc trưng vùng cao nguyên Đà Lạt.",
    story:
      "Thu hái chọn lọc 100% trái chín từ nông trại Cầu Đất ở độ cao 1.500m, sơ chế washed sạch vị và rang mới mỗi tuần tại xưởng Aurora để giữ trọn tầng hương cam vàng, caramel và hạt dẻ nướng.",
    specs: [
      ["Xuất xứ", "Cầu Đất, Đà Lạt (1.500m)"],
      ["Khối lượng", "500g (túi van 1 chiều)"],
      ["Mức rang", "Medium Roast (Rang vừa)"],
      ["Hương vị", "Hoa nhài, cam vàng, caramel"],
      ["Hạn sử dụng", "6 tháng kể từ ngày rang"],
    ],
    reviews: [
      { id: "r1", name: "Anh Tuấn", date: "15/12/2026", stars: 5, variant: "Pour-Over", text: "Thơm dịu, không gắt. Pha V60 nước 92°C lên vị ngọt hậu rất rõ, đóng gói cẩn thận." },
      { id: "r2", name: "Minh Thư", date: "08/12/2026", stars: 5, variant: "Nguyên hạt", text: "Mình mua lần thứ 3 rồi, hạt đều và mới rang. Dùng điểm tích lũy trừ được 20% khá hời." },
      { id: "r3", name: "Quốc Huy", date: "01/12/2026", stars: 4, variant: "Xay phin", text: "Uống đậm vừa, dễ uống buổi sáng. Giao hàng nhanh hơn dự kiến." },
    ],
  },
  {
    id: "p2",
    slug: "ly-su-aurora-espresso",
    cat: "cup",
    catLabel: "Ly & Bình gốm",
    num: "02",
    name: "Ly sứ Aurora Espresso",
    price: 320000,
    stock: 12,
    rating: 4.8,
    variants: ["Kem ấm", "Rêu trầm", "Đất nung"],
    img: "https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?auto=format&fit=crop&w=900&q=85",
    gallery: [
      "https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?auto=format&fit=crop&w=1200&q=85",
      "https://images.unsplash.com/photo-1517256064527-09c73fc73e38?auto=format&fit=crop&w=1200&q=85",
      "https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?auto=format&fit=crop&w=1200&q=85",
    ],
    desc: "Gốm nung thủ công ở 1.250°C, thành dày giữ nhiệt tốt và khắc logo AU tinh giản.",
    story:
      "Mỗi chiếc ly được chuốt tay bởi xưởng gốm nhỏ tại Bình Dương, phủ men lì tự nhiên mang cảm giác mộc mạc khi chạm vào. Dung tích chuẩn cho espresso đôi, cortado hoặc flat white.",
    specs: [
      ["Chất liệu", "Sứ gốm thủ công men lì"],
      ["Dung tích", "180ml"],
      ["Kích thước", "Cao 7.5cm × Miệng 7.2cm"],
      ["Bảo quản", "Dùng được máy rửa chén & lò vi sóng"],
      ["Đóng gói", "Hộp kraft lót chống sốc"],
    ],
    reviews: [
      { id: "r4", name: "Hoàng Lan", date: "18/12/2026", stars: 5, variant: "Kem ấm", text: "Màu kem bên ngoài đẹp hơn ảnh, cầm chắc tay. Uống cà phê sáng thấy chill hơn hẳn." },
      { id: "r5", name: "Đức Anh", date: "10/12/2026", stars: 5, variant: "Rêu trầm", text: "Hoàn thiện rất đẹp, đóng gói kỹ không trầy xước gì." },
    ],
  },
  {
    id: "p3",
    slug: "tui-tote-canvas-aurora",
    cat: "apparel",
    catLabel: "Phụ kiện",
    num: "03",
    name: "Túi Tote Canvas",
    price: 185000,
    stock: 25,
    rating: 4.9,
    variants: ["Tự nhiên", "Than"],
    img: "https://images.unsplash.com/photo-1597484661643-2f5fef640dd1?auto=format&fit=crop&w=900&q=85",
    gallery: [
      "https://images.unsplash.com/photo-1597484661643-2f5fef640dd1?auto=format&fit=crop&w=1200&q=85",
      "https://images.unsplash.com/photo-1544816155-12df9643f363?auto=format&fit=crop&w=1200&q=85",
      "https://images.unsplash.com/photo-1554118811-1e0d58224f24?auto=format&fit=crop&w=1200&q=85",
    ],
    desc: "Vải canvas 12oz dệt dày đứng form, đựng vừa laptop 14 inch và sổ tay.",
    story:
      "Thiết kế tối giản cho những buổi làm việc tại quán. Bên trong có ngăn phụ đựng chìa khóa/tai nghe và cúc bấm nam châm giữ đồ gọn gàng.",
    specs: [
      ["Chất liệu", "Canvas cotton 12oz"],
      ["Kích thước", "38cm × 34cm × đáy 10cm"],
      ["Tải trọng", "Tối đa 8kg"],
      ["Chi tiết", "Ngăn phụ bên trong, cúc nam châm"],
      ["Vệ sinh", "Giặt tay nước lạnh, tránh tẩy mạnh"],
    ],
    reviews: [
      { id: "r6", name: "Khánh Vy", date: "14/12/2026", stars: 5, variant: "Tự nhiên", text: "Vải dày dặn, đường may chắc chắn, đựng vừa MacBook 14 inch và bình nước." },
    ],
  },
  {
    id: "p4",
    slug: "binh-giu-nhiet-matte",
    cat: "cup",
    catLabel: "Ly & Bình gốm",
    num: "04",
    name: "Bình giữ nhiệt Matte",
    price: 420000,
    stock: 8,
    rating: 5.0,
    variants: ["350ml", "500ml"],
    img: "https://images.unsplash.com/photo-1602143407151-7111542de6e8?auto=format&fit=crop&w=900&q=85",
    gallery: [
      "https://images.unsplash.com/photo-1602143407151-7111542de6e8?auto=format&fit=crop&w=1200&q=85",
      "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=1200&q=85",
      "https://images.unsplash.com/photo-1501339847302-ac426a4a7cbb?auto=format&fit=crop&w=1200&q=85",
    ],
    desc: "Inox 304 hai lớp chân không, giữ nóng/lạnh đến 12 tiếng, nắp chống tràn cao cấp.",
    story:
      "Lớp sơn tĩnh điện nhám mịn chống bám vân tay, vừa tay cầm và gọn trong ngăn túi balo hoặc hộc đựng ly trên xe. Có thể mang tới Aurora để giảm 10.000đ mỗi ly take-away.",
    specs: [
      ["Chất liệu", "Inox 304 cao cấp (BPA Free)"],
      ["Khả năng giữ nhiệt", "Nóng 8–10h · Lạnh 12h"],
      ["Bề mặt", "Sơn tĩnh điện Matte chống xước"],
      ["Nắp bình", "Gioăng silicone chống rò rỉ 360°"],
      ["Ưu đãi quán", "Mang bình giảm 10.000đ/đồ uống"],
    ],
    reviews: [
      { id: "r7", name: "Trọng Nghĩa", date: "16/12/2026", stars: 5, variant: "500ml", text: "Bỏ đá từ sáng đến chiều vẫn còn lạnh, nắp kín tuyệt đối không đổ nước trong balo." },
    ],
  },
];

export const STORE_EVENTS: StoreEvent[] = [
  {
    slug: "giai-dieu-mua-dong",
    tag: "Acoustic",
    date: "26.12",
    title: "Giai điệu mùa đông",
    desc: "Band nhạc sống mộc mạc tại Tầng 2 & Sân thượng từ 19:30.",
    img: "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?auto=format&fit=crop&w=900&q=85",
    time: "19:30 – 21:30",
    zone: "Tầng 2 & Sân thượng",
  },
  {
    slug: "workshop-pour-over-thu-cong",
    tag: "Workshop",
    date: "27.12",
    title: "Pour-Over thủ công",
    desc: "Chọn hạt, kiểm soát nhiệt độ nước và chiết xuất cùng barista.",
    img: "https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?auto=format&fit=crop&w=900&q=85",
    time: "09:30 – 11:30",
    zone: "Quầy bar Tầng 1",
  },
  {
    slug: "me-rang-arabica-moi",
    tag: "Journal",
    date: "18.12",
    title: "Mẻ rang Arabica mới",
    desc: "Câu chuyện thu hái từ nông trại cao nguyên Cầu Đất về quán.",
    img: "https://images.unsplash.com/photo-1447933601403-0c6688de566e?auto=format&fit=crop&w=900&q=85",
    time: "Phát hành tháng 12",
    zone: "Aurora Roastery",
  },
];

export function getProductBySlug(slug: string): MerchProduct | undefined {
  return MERCH_PRODUCTS.find((p) => p.slug === slug);
}
