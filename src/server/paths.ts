// paths.ts 模块：封装该文件相关的类型、常量与函数实现
import path from 'node:path';

/** paths 函数的业务处理逻辑。
 */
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

/** isSafeSegment 函数的业务处理逻辑。
 * @param s s 入参
 * @returns 处理结果
 */
export const isSafeSegment = (s: string): boolean => {
  return typeof s === 'string' && s.length > 0 && s.length <= 128 && !s.includes('..') && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(s);
};
