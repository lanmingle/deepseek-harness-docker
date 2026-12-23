// 容器路径与环境配置：集中解析可被环境变量覆盖的目录、数据文件、端口与平台命令名
import path from 'node:path';

const parsePort = (raw: string | undefined, fallback: number, name: string): number => {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const trimmed = raw.trim();
  const value = Number(trimmed);
  if (!/^\d+$/.test(trimmed) || !Number.isInteger(value) || value < 1 || value > 65535) {
    console.warn(`[manager] 环境变量 ${name}=${raw} 不是有效端口（需为 1-65535 的整数），已回退默认端口 ${fallback}`);
    return fallback;
  }
  return value;
};

export const paths = {
  get appDir() { return process.env.APP_DIR || '/app'; },
  get dataDir() { return process.env.DATA_DIR || '/data'; },
  get workDir() { return process.env.WORK_DIR || '/work'; },
  get dshInstallDir() { return process.env.DSH_INSTALL_DIR || '/usr/local/opt/dsh'; },
  get seedDir() { return process.env.SEED_DIR || path.join(this.appDir, 'seed'); },
  get publicDir() { return process.env.PUBLIC_DIR || path.join(this.appDir, 'public'); },
  get presetVersionFile() { return path.join(this.appDir, 'version'); },
  get configFile() { return path.join(this.dataDir, 'config.json'); },
  get logsDir() { return path.join(this.dataDir, 'logs'); },
  get envsDir() { return path.join(this.dataDir, 'envs'); },
  get backupsRootDir() { return path.join(this.dataDir, 'backups'); },
  get backupsDir() { return path.join(this.backupsRootDir, 'envs'); },
  get toolBackupsDir() { return path.join(this.backupsRootDir, 'tool-configs'); },
  get cacheDir() { return path.join(this.dataDir, 'cache'); },
  get dshLogFile() { return path.join(this.logsDir, 'dsh.log'); },
  get opsLogFile() { return path.join(this.logsDir, 'operations.log'); },
  get remoteVersionsCacheFile() { return path.join(this.cacheDir, 'dsh-remote-versions.json'); },
  get pnpmStoreDir() { return process.env.PNPM_STORE_DIR || '/app/pnpm-store'; },
  get port() { return parsePort(process.env.PORT, 3080, 'PORT'); },
  get dshPort() { return parsePort(process.env.DSH_PORT, 3079, 'DSH_PORT'); },
  get dshOrigin() { return `http://127.0.0.1:${this.dshPort}`; },
  get npmCmd() { return process.platform === 'win32' ? 'npm.cmd' : 'npm'; },
  get pnpmCmd() { return process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'; },
};

/** 校验环境 ID、版本目录名等路径段：仅允许字母数字开头且不含 .. 的长度受限字符集。 */
export const isSafeSegment = (s: string): boolean => {
  return typeof s === 'string' && s.length > 0 && s.length <= 128 && !s.includes('..') && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(s);
};
