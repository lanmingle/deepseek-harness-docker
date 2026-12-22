// 容器路径配置：集中定义可被环境变量覆盖的目录、文件、端口与命令路径
import path from 'node:path';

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
  get port() { return Number(process.env.PORT) || 3080; },
  get dshPort() { return Number(process.env.DSH_PORT) || 3079; },
  get dshOrigin() { return `http://127.0.0.1:${this.dshPort}`; },
  get npmCmd() { return process.platform === 'win32' ? 'npm.cmd' : 'npm'; },
  get pnpmCmd() { return process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'; },
};

export const isSafeSegment = (s: string): boolean => {
  return typeof s === 'string' && s.length > 0 && s.length <= 128 && !s.includes('..') && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(s);
};
