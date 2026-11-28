// All money is in integer minor units (fils) to avoid float errors.
function splitMilestones(netFils, percents = [50, 30, 20], vatRate = 5) {
  const totalVat = Math.round((netFils * vatRate) / 100);
  const grossTotal = netFils + totalVat;

  const nets = [];
  let allocated = 0;
  percents.forEach((p, i) => {
    const isLast = i === percents.length - 1;
    const amt = isLast ? netFils - allocated : Math.round((netFils * p) / 100);
    nets.push(amt);
    allocated += amt;
  });

  const vats = [];
  let vatAllocated = 0;
  nets.forEach((n, i) => {
    const isLast = i === nets.length - 1;
    const v = isLast ? totalVat - vatAllocated : Math.round((n * vatRate) / 100);
    vats.push(v);
    vatAllocated += v;
  });

  return {
    milestones: nets.map((n, i) => ({ net: n, vat: vats[i], gross: n + vats[i] })),
    total: { net: netFils, vat: totalVat, gross: grossTotal },
  };
}

module.exports = { splitMilestones };