// For out/gmx-node.cjs and gmx-node-mt.cjs only: the command sees the environment (GMXLIB, GMX_MAXBACKUP, ...) as a normal gmx does
Module["preRun"] = () => Object.assign(ENV, process.env);
