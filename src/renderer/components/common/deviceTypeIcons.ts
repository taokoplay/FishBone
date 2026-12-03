import {
  IconBan, IconBrandAndroid, IconBrowser, IconDeviceDesktop, IconDeviceLaptop, IconDeviceMobile, IconPackage, IconPuzzle,
} from '@tabler/icons-react'
import type { ProjectType } from '../../../shared/models'

/**
 * 项目类型 → 图标：新建/编辑项目弹窗与版本抽屉的设备类型共用同一套图标，
 * 避免两处各维护一份映射后图标风格走偏。
 * 空字符串代表「不指定」（仅版本设备类型使用）。
 */
export const DEVICE_TYPE_ICONS: Record<ProjectType | '', typeof IconBan> = {
  '': IconBan,
  iOS: IconDeviceMobile,
  '安卓 APP': IconBrandAndroid,
  'Mac 桌面端': IconDeviceLaptop,
  '安卓桌面端': IconDeviceDesktop,
  Web: IconBrowser,
  Skills: IconPuzzle,
  SDK: IconPackage,
}
