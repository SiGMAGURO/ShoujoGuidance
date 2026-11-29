import { parseSvgPathCommands } from '../engine/path_morpher.js';

/**
 * 上下半身肌肉骨骼節點圖 (參考 yemount/pose-animator) & 等錨點插值基準 (參考 Minibrams/svg-path-morph)
 */

export const UPPER_BODY_BONES = [
  { id: 'sternum', label: '胸骨固定點', x: 200, y: 112, z: 0.1, radius: 75, pinned: true },
  { id: 'clavicle_L', label: '左鎖骨固定點', x: 120, y: 66, z: 0.15, radius: 65, pinned: true },
  { id: 'clavicle_R', label: '右鎖骨固定點', x: 280, y: 66, z: 0.15, radius: 65, pinned: true },
  { id: 'pectoral_L', label: '左胸肌上緣', x: 142, y: 126, z: 0.45, radius: 72, springK: 0.24, damping: 0.78, maxOffset: 24 },
  { id: 'pectoral_R', label: '右胸肌上緣', x: 258, y: 126, z: 0.45, radius: 72, springK: 0.24, damping: 0.78, maxOffset: 24 },
  { id: 'breast_core_L', label: '左乳房質心', x: 136, y: 184, z: 0.85, radius: 85, springK: 0.16, damping: 0.85, maxOffset: 38 },
  { id: 'breast_core_R', label: '右乳房質心', x: 264, y: 184, z: 0.85, radius: 85, springK: 0.16, damping: 0.85, maxOffset: 38 },
  { id: 'breast_lower_L', label: '左乳下垂點', x: 136, y: 222, z: 0.75, radius: 62, springK: 0.14, damping: 0.86, maxOffset: 32 },
  { id: 'breast_lower_R', label: '右乳下垂點', x: 264, y: 222, z: 0.75, radius: 62, springK: 0.14, damping: 0.86, maxOffset: 32 },
  { id: 'nipple_L', label: '左突起頂端', x: 132, y: 180, z: 1.20, radius: 24, springK: 0.32, damping: 0.75, maxOffset: 35 },
  { id: 'nipple_R', label: '右突起頂端', x: 268, y: 180, z: 1.20, radius: 24, springK: 0.32, damping: 0.75, maxOffset: 35 }
];

export const UPPER_BODY_SPRINGS = [
  { a: 'clavicle_L', b: 'pectoral_L', stiffness: 0.18 },
  { a: 'clavicle_R', b: 'pectoral_R', stiffness: 0.18 },
  { a: 'sternum', b: 'pectoral_L', stiffness: 0.14 },
  { a: 'sternum', b: 'pectoral_R', stiffness: 0.14 },
  { a: 'pectoral_L', b: 'breast_core_L', stiffness: 0.20 },
  { a: 'pectoral_R', b: 'breast_core_R', stiffness: 0.20 },
  { a: 'breast_core_L', b: 'breast_lower_L', stiffness: 0.22 },
  { a: 'breast_core_R', b: 'breast_lower_R', stiffness: 0.22 },
  { a: 'breast_core_L', b: 'nipple_L', stiffness: 0.28 },
  { a: 'breast_core_R', b: 'nipple_R', stiffness: 0.28 }
];

export const UPPER_DEFORM_SELECTORS = [
  '#torso-base path',
  '#breast-L path',
  '#breast-R path',
  '#areola-L ellipse',
  '#areola-R ellipse',
  '#nipple-L path',
  '#nipple-R path',
  '#specular-layer path',
  '#specular-layer ellipse',
  '#clip-breast-path-L',
  '#clip-breast-path-R'
];

export const LOWER_BODY_BONES = [
  { id: 'pubis_top', label: '上腹中線固定', x: 225, y: 22, z: 0.15, radius: 46, pinned: true },
  { id: 'hip_L', label: '左腰髖軟組織', x: 108, y: 58, z: 0.35, radius: 95, springK: 0.24, damping: 0.78, maxOffset: 24 },
  { id: 'hip_R', label: '右腰髖軟組織', x: 342, y: 58, z: 0.35, radius: 95, springK: 0.24, damping: 0.78, maxOffset: 24 },
  { id: 'thigh_L', label: '左大腿肌群', x: 112, y: 178, z: 0.65, radius: 165, springK: 0.18, damping: 0.82, maxOffset: 85 },
  { id: 'thigh_R', label: '右大腿肌群', x: 338, y: 178, z: 0.65, radius: 165, springK: 0.18, damping: 0.82, maxOffset: 85 },
  { id: 'groin_L', label: '左腹股溝牽連點', x: 168, y: 132, z: 0.45, radius: 75, springK: 0.22, damping: 0.78, maxOffset: 45 },
  { id: 'groin_R', label: '右腹股溝牽連點', x: 282, y: 132, z: 0.45, radius: 75, springK: 0.22, damping: 0.78, maxOffset: 45 },
  { id: 'outer_fold_L', label: '左外唇軟組織', x: 196, y: 156, z: 0.85, radius: 56, springK: 0.19, damping: 0.84, maxOffset: 42 },
  { id: 'outer_fold_R', label: '右外唇軟組織', x: 254, y: 156, z: 0.85, radius: 56, springK: 0.19, damping: 0.84, maxOffset: 42 },
  { id: 'inner_lip_L', label: '左內唇邊緣', x: 214, y: 158, z: 1.05, radius: 38, springK: 0.25, damping: 0.77, maxOffset: 36 },
  { id: 'inner_lip_R', label: '右內唇邊緣', x: 236, y: 158, z: 1.05, radius: 38, springK: 0.25, damping: 0.77, maxOffset: 36 },
  { id: 'top_node', label: '頂端敏感點', x: 225, y: 122, z: 1.15, radius: 44, springK: 0.28, damping: 0.76, maxOffset: 18 }
];

export const LOWER_BODY_SPRINGS = [
  { a: 'pubis_top', b: 'hip_L', stiffness: 0.18 },
  { a: 'pubis_top', b: 'hip_R', stiffness: 0.18 },
  { a: 'hip_L', b: 'thigh_L', stiffness: 0.16 },
  { a: 'hip_R', b: 'thigh_R', stiffness: 0.16 },
  { a: 'hip_L', b: 'groin_L', stiffness: 0.20 },
  { a: 'hip_R', b: 'groin_R', stiffness: 0.20 },
  { a: 'pubis_top', b: 'groin_L', stiffness: 0.15 },
  { a: 'pubis_top', b: 'groin_R', stiffness: 0.15 },
  { a: 'thigh_L', b: 'groin_L', stiffness: 0.24 },
  { a: 'thigh_R', b: 'groin_R', stiffness: 0.24 },
  { a: 'groin_L', b: 'outer_fold_L', stiffness: 0.22 },
  { a: 'groin_R', b: 'outer_fold_R', stiffness: 0.22 },
  { a: 'outer_fold_L', b: 'inner_lip_L', stiffness: 0.20 },
  { a: 'outer_fold_R', b: 'inner_lip_R', stiffness: 0.20 },
  { a: 'top_node', b: 'inner_lip_L', stiffness: 0.26 },
  { a: 'top_node', b: 'inner_lip_R', stiffness: 0.26 },
  { a: 'top_node', b: 'outer_fold_L', stiffness: 0.14 },
  { a: 'top_node', b: 'outer_fold_R', stiffness: 0.14 },
  { a: 'top_node', b: 'pubis_top', stiffness: 0.10 }
];

export const LOWER_DEFORM_SELECTORS = [
  '#pelvis-base path',
  '#thigh-L path',
  '#thigh-R path',
  '#outer-fold-L path',
  '#outer-fold-R path',
  '#cleft-seam',
  '#inner-structure path',
  '#inner-structure ellipse',
  '#central-cavity path',
  '#specular-layer path',
  '#specular-layer ellipse',
  '#pelvis-clip-path',
  '#vestibule-clip-path',
  '#cavity-clip-path'
];

// 前庭剪裁視窗 (vestibule-clip)：由外唇內側合縫圍成，取代 opacity 隱藏內部器官
// 0: 一線天閉合時寬度為 0 (完全裁切藏住內唇、包皮與空腔)；1~3 依肥大與展開程度擴張至 y=104 完整露出包皮
export const VESTIBULE_CLIP_CLOSED_FRAMES = [
  parseSvgPathCommands('M 225 112 C 225 122, 225 138, 225 158 C 225 172, 225 182, 225 188 C 225 182, 225 172, 225 158 C 225 138, 225 122, 225 112 Z'),
  parseSvgPathCommands('M 225 107 C 234.0 116, 238.0 136, 237.5 158 C 237.0 174, 233.0 184, 225 189 C 217.0 184, 213.0 174, 212.5 158 C 212.0 136, 216.0 116, 225 107 Z'),
  parseSvgPathCommands('M 225 106 C 239.0 115, 245.0 136, 244.0 159 C 243.0 176, 236.0 186, 225 190 C 214.0 186, 207.0 176, 206.0 159 C 205.0 136, 211.0 115, 225 106 Z'),
  parseSvgPathCommands('M 225 105 C 244.0 114, 252.0 136, 250.5 160 C 249.0 178, 239.0 188, 225 191 C 211.0 188, 201.0 178, 199.5 160 C 198.0 136, 206.0 114, 225 105 Z')
];

export const VESTIBULE_CLIP_OPEN_FRAMES = [
  parseSvgPathCommands('M 225 106 C 242.0 117, 250.0 138, 250.0 159 C 250.0 176, 241.0 187, 225 191 C 209.0 187, 200.0 176, 200.0 159 C 200.0 138, 208.0 117, 225 106 Z'),
  parseSvgPathCommands('M 225 105 C 246.0 116, 255.0 138, 255.0 159 C 255.0 177, 244.0 188, 225 192 C 206.0 188, 195.0 177, 195.0 159 C 195.0 138, 204.0 116, 225 105 Z'),
  parseSvgPathCommands('M 225 104 C 251.0 115, 260.0 137, 260.0 160 C 260.0 178, 247.0 189, 225 193 C 203.0 189, 190.0 178, 190.0 160 C 190.0 137, 199.0 115, 225 104 Z'),
  parseSvgPathCommands('M 225 103 C 256.0 114, 265.0 137, 265.0 160 C 265.0 179, 250.0 190, 225 194 C 200.0 190, 185.0 179, 185.0 160 C 185.0 137, 194.0 114, 225 103 Z')
];

// 中心開口 State_0 (左右座標完全重合於 x=225，確保單邊快速撥弄時蒙皮權重一致、不會被拉出細縫) 與 State_1 (圓潤擴張)
// 依據解剖參考圖，真正陰道口位於前庭下 1/3 (y = 152 ~ 185)，上方留出粉紅前庭壁
export const CAVITY_STATE_0_CMDS = parseSvgPathCommands(
  'M 225 152 C 225 158, 225 164, 225 169 C 225 174, 225 179, 225 184 C 225 179, 225 174, 225 169 C 225 164, 225 158, 225 152 Z'
);

export const CAVITY_STATE_1_CMDS = parseSvgPathCommands(
  'M 225 152.5 C 235.2 153.8, 241.2 160.2, 240.4 168.5 C 239.6 177.2, 235.5 184.0, 225 184.8 C 214.2 183.8, 209.6 176.8, 209.2 168.8 C 208.8 160.5, 214.8 153.6, 225 152.5 Z'
);

// 左右內唇 State_0 (閉合) 與 State_1 (撐開)，採 8 段等錨點平滑波浪貝茲曲線
// 0: 一線天 | 1: 緊緻微露 | 2: 柔嫩外翻 (波浪不對稱) | 3: 飽滿肥大 (多段皺褶波浪邊緣)
export const LABIA_L_CLOSED_FRAMES = [
  parseSvgPathCommands('M 224.5 123 C 223.2 128, 222.5 134, 222.2 141 C 222.0 147, 221.8 153, 221.8 159 C 221.8 165, 222.2 171, 222.6 176 C 223.2 180, 224.0 183, 225.0 185 C 223.6 178, 223.0 170, 222.8 162 C 222.7 154, 222.9 144, 223.5 134 C 223.9 129, 224.2 126, 224.5 123 Z'),
  parseSvgPathCommands('M 224.0 121 C 219.5 126, 216.2 133, 215.2 141 C 214.2 147, 214.0 153, 214.4 159 C 214.8 165, 215.6 171, 217.2 177 C 219.0 181, 221.8 184, 225.0 185 C 223.2 177, 222.5 168, 222.5 159 C 222.5 150, 222.8 140, 223.4 131 C 223.7 127, 223.9 124, 224.0 121 Z'),
  parseSvgPathCommands('M 223.8 120 C 216.0 124, 211.0 131, 209.5 140 C 207.0 146, 209.5 153, 208.2 159 C 207.2 166, 210.5 172, 213.2 178 C 216.2 182, 220.5 185, 225.0 186 C 223.0 177, 222.5 168, 222.5 159 C 222.5 149, 222.9 139, 223.4 130 C 223.6 126, 223.7 123, 223.8 120 Z'),
  parseSvgPathCommands('M 223.5 119 C 213.5 122, 206.5 129, 204.2 139 C 201.0 145, 205.5 152, 203.0 159 C 200.8 166, 206.2 173, 209.2 179 C 213.2 184, 219.0 186, 225.0 187 C 223.0 177, 222.5 168, 222.5 159 C 222.5 149, 222.8 139, 223.2 129 C 223.3 125, 223.4 122, 223.5 119 Z')
];

// 撐開時呈傘狀/三角展開：內緣上方斜向敞開露出粉紅前庭，下方包夾下移的陰道口
export const LABIA_L_OPEN_FRAMES = [
  parseSvgPathCommands('M 224.5 123 C 216.0 128, 208.5 135, 204.5 143 C 202.0 149, 201.8 154, 201.8 159 C 201.8 165, 203.2 171, 206.0 177 C 210.0 182, 217.0 185, 225.0 187 C 214.0 182, 208.0 174, 207.5 166 C 207.0 158, 209.0 148, 213.5 139 C 217.0 132, 221.5 126, 224.5 123 Z'),
  parseSvgPathCommands('M 224.0 121 C 213.0 126, 203.5 133, 199.5 142 C 197.2 148, 197.5 153, 197.8 159 C 198.2 165, 199.8 172, 203.0 178 C 208.0 183, 216.0 186, 225.0 188 C 213.5 182, 207.8 174, 207.2 166 C 206.8 158, 208.8 147, 213.0 138 C 216.5 131, 221.0 125, 224.0 121 Z'),
  parseSvgPathCommands('M 223.8 120 C 210.5 125, 199.0 132, 194.5 141 C 191.5 147, 194.0 153, 193.2 159 C 192.5 166, 195.8 173, 199.5 179 C 205.5 185, 215.0 188, 225.0 189 C 213.2 182, 207.5 174, 207.0 166 C 206.5 158, 208.5 147, 212.8 137 C 216.2 130, 220.8 124, 223.8 120 Z'),
  parseSvgPathCommands('M 223.5 119 C 208.0 123, 194.5 130, 189.5 140 C 186.2 146, 190.2 152, 188.5 159 C 187.0 166, 191.8 174, 196.2 180 C 203.0 186, 213.8 189, 225.0 190 C 213.0 182, 207.2 174, 206.8 166 C 206.2 157, 208.2 146, 212.5 136 C 216.0 129, 220.5 123, 223.5 119 Z')
];

// 右側維持自然波浪與微幅不對稱
export const LABIA_R_CLOSED_FRAMES = [
  parseSvgPathCommands('M 225.5 123 C 226.8 128, 227.5 134, 227.8 141 C 228.0 147, 228.2 153, 228.2 159 C 228.2 165, 227.8 171, 227.4 176 C 226.8 180, 226.0 183, 225.0 185 C 226.4 178, 227.0 170, 227.2 162 C 227.3 154, 227.1 144, 226.5 134 C 226.1 129, 225.8 126, 225.5 123 Z'),
  parseSvgPathCommands('M 226.0 121 C 230.5 126, 233.8 133, 234.8 141 C 235.8 147, 236.0 153, 235.6 159 C 235.2 165, 234.4 171, 232.8 177 C 231.0 181, 228.2 184, 225.0 185 C 226.8 177, 227.5 168, 227.5 159 C 227.5 150, 227.2 140, 226.6 131 C 226.3 127, 226.1 124, 226.0 121 Z'),
  parseSvgPathCommands('M 226.2 120 C 233.5 125, 239.2 132, 240.8 141 C 242.5 147, 239.8 154, 241.5 161 C 242.8 167, 239.2 173, 236.5 178 C 233.5 182, 229.5 185, 225.0 186 C 227.0 177, 227.5 168, 227.5 159 C 227.5 149, 227.1 139, 226.6 130 C 226.4 126, 226.3 123, 226.2 120 Z'),
  parseSvgPathCommands('M 226.5 119 C 235.8 123, 243.5 130, 246.2 140 C 248.8 147, 244.5 154, 247.0 162 C 249.0 169, 243.5 175, 240.2 180 C 236.5 184, 231.0 186, 225.0 187 C 227.0 177, 227.5 168, 227.5 159 C 227.5 149, 227.2 139, 226.8 129 C 226.7 125, 226.6 122, 226.5 119 Z')
];

export const LABIA_R_OPEN_FRAMES = [
  parseSvgPathCommands('M 225.5 123 C 234.0 128, 241.5 135, 245.5 143 C 248.0 149, 248.2 154, 248.2 159 C 248.2 165, 246.8 171, 244.0 177 C 240.0 182, 233.0 185, 225.0 187 C 236.0 182, 242.0 174, 242.5 166 C 243.0 158, 241.0 148, 236.5 139 C 233.0 132, 228.5 126, 225.5 123 Z'),
  parseSvgPathCommands('M 226.0 121 C 237.0 126, 246.5 133, 250.5 142 C 252.8 148, 252.5 153, 252.2 159 C 251.8 165, 250.2 172, 247.0 178 C 242.0 183, 234.0 186, 225.0 188 C 236.5 182, 242.2 174, 242.8 166 C 243.2 158, 241.2 147, 237.0 138 C 233.5 131, 229.0 125, 226.0 121 Z'),
  parseSvgPathCommands('M 226.2 120 C 239.2 125, 250.8 133, 255.5 142 C 258.2 148, 255.8 154, 256.8 161 C 257.5 167, 254.0 173, 250.2 179 C 244.2 185, 235.0 188, 225.0 189 C 236.8 182, 242.5 174, 243.0 166 C 243.5 158, 241.5 147, 237.2 137 C 233.8 130, 229.2 124, 226.2 120 Z'),
  parseSvgPathCommands('M 226.5 119 C 241.5 124, 255.2 131, 260.5 141 C 263.5 147, 259.5 154, 261.2 162 C 262.8 168, 258.0 174, 253.5 180 C 246.8 186, 236.2 189, 225.0 190 C 237.0 182, 242.8 174, 243.2 166 C 243.8 157, 241.8 146, 237.5 136 C 234.0 129, 229.5 123, 226.5 119 Z')
];

// 黏膜高光弧線 State_0 -> State_1 (永遠緊貼內唇濕潤緣)
export const SPECULAR_L_STATE_0_CMDS = parseSvgPathCommands('M 218 140 C 215 150, 215 164, 218 174');
export const SPECULAR_L_STATE_1_CMDS = parseSvgPathCommands('M 205 142 C 200 152, 200 166, 205 176');
export const SPECULAR_R_STATE_0_CMDS = parseSvgPathCommands('M 232 140 C 235 150, 235 164, 232 174');
export const SPECULAR_R_STATE_1_CMDS = parseSvgPathCommands('M 245 142 C 250 152, 250 166, 245 176');

// 陰道口內壁橫紋 State_0 (收束細縫) -> State_1 (隨開口擴張對齊)
export const CAVITY_RUGAE_1_STATE_0_CMDS = parseSvgPathCommands('M 223 163 C 224.2 164, 225.8 164, 227 163');
export const CAVITY_RUGAE_1_STATE_1_CMDS = parseSvgPathCommands('M 211 162 C 218 166, 232 166, 239 162');
export const CAVITY_RUGAE_2_STATE_0_CMDS = parseSvgPathCommands('M 223 172 C 224.2 173, 225.8 173, 227 172');
export const CAVITY_RUGAE_2_STATE_1_CMDS = parseSvgPathCommands('M 212 173 C 219 177, 231 177, 238 173');

// 陰蒂繫帶折線 State_0 (閉合垂直) -> State_1 (撐開往兩側對齊展開的內唇上方)
export const FRENULUM_L_STATE_0_CMDS = parseSvgPathCommands('M 224.2 126 C 223.2 132, 222.5 138, 222.5 144');
export const FRENULUM_L_STATE_1_CMDS = parseSvgPathCommands('M 223.8 126 C 219.5 132, 215.5 138, 213.5 145');
export const FRENULUM_R_STATE_0_CMDS = parseSvgPathCommands('M 225.8 126 C 226.8 132, 227.5 138, 227.5 144');
export const FRENULUM_R_STATE_1_CMDS = parseSvgPathCommands('M 226.2 126 C 230.5 132, 234.5 138, 236.5 145');

// 小陰唇肥大皺褶紋理：Closed/Open Frames 對應 labiaAppearance 0~3 與開口撐開程度，確保紋路隨葉片同步位移對齊
export const LABIA_FOLD_L1_CLOSED_FRAMES = [
  parseSvgPathCommands('M 223.5 136 C 223.0 145, 222.8 156, 223.2 168'),
  parseSvgPathCommands('M 218.0 135 C 216.2 145, 216.0 156, 218.0 169'),
  parseSvgPathCommands('M 214.0 134 C 210.8 144, 211.5 156, 214.5 171'),
  parseSvgPathCommands('M 210.5 133 C 205.5 144, 206.5 157, 210.5 173')
];
export const LABIA_FOLD_L1_OPEN_FRAMES = [
  parseSvgPathCommands('M 212.0 136 C 207.0 146, 206.0 158, 209.5 171'),
  parseSvgPathCommands('M 209.0 135 C 203.0 145, 202.0 158, 206.0 172'),
  parseSvgPathCommands('M 205.5 134 C 198.0 145, 198.5 159, 203.0 174'),
  parseSvgPathCommands('M 201.5 133 C 193.0 145, 194.0 159, 200.0 175')
];
export const LABIA_FOLD_R1_CLOSED_FRAMES = [
  parseSvgPathCommands('M 226.5 136 C 227.0 145, 227.2 156, 226.8 168'),
  parseSvgPathCommands('M 232.0 135 C 233.8 145, 234.0 156, 232.0 169'),
  parseSvgPathCommands('M 236.0 134 C 239.2 145, 238.5 157, 235.5 171'),
  parseSvgPathCommands('M 239.5 133 C 244.5 145, 243.5 158, 239.5 173')
];
export const LABIA_FOLD_R1_OPEN_FRAMES = [
  parseSvgPathCommands('M 238.0 136 C 243.0 146, 244.0 158, 240.5 171'),
  parseSvgPathCommands('M 241.0 135 C 247.0 145, 248.0 158, 244.0 172'),
  parseSvgPathCommands('M 244.5 134 C 252.0 145, 251.5 159, 247.0 174'),
  parseSvgPathCommands('M 248.5 133 C 257.0 145, 256.0 159, 250.0 175')
];

// 陰蒂包皮 State_0 (垂下覆蓋) -> State_1 (中央上提露出陰蒂，左右兩腳始終緊貼內唇頂端不脫離)
export const HOOD_FILL_STATE_0_CMDS = parseSvgPathCommands(
  'M 216.5 126.5 C 219.0 116.5, 222.0 112.0, 225.0 112.0 C 228.0 112.0, 231.0 116.5, 233.5 126.5 C 230.0 124.2, 227.5 123.5, 225.0 123.5 C 222.5 123.5, 220.0 124.2, 216.5 126.5 Z'
);
export const HOOD_FILL_STATE_1_CMDS = parseSvgPathCommands(
  'M 216.0 125.5 C 218.5 114.5, 221.5 110.0, 225.0 110.0 C 228.5 110.0, 231.5 114.5, 234.0 125.5 C 230.5 121.0, 227.8 119.0, 225.0 119.0 C 222.2 119.0, 219.5 121.0, 216.0 125.5 Z'
);
export const HOOD_LINE_STATE_0_CMDS = parseSvgPathCommands(
  'M 217.0 126.0 C 220.0 124.0, 222.5 123.2, 225.0 123.2 C 227.5 123.2, 230.0 124.0, 233.0 126.0'
);
export const HOOD_LINE_STATE_1_CMDS = parseSvgPathCommands(
  'M 216.5 125.0 C 219.5 120.8, 222.2 118.8, 225.0 118.8 C 227.8 118.8, 230.5 120.8, 233.5 125.0'
);
