using System.Text.Json;
using LibreHardwareMonitor.Hardware;

var computer = new Computer
{
    IsCpuEnabled = true,
    IsGpuEnabled = true,
    IsMemoryEnabled = true,
    IsMotherboardEnabled = true,
    IsStorageEnabled = false,
    IsControllerEnabled = false,
};

computer.Open();
var visitor = new UpdateVisitor();
using var stdin = Console.In;
using var stdout = Console.Out;

while (stdin.ReadLine() is { } line)
{
    var command = line.Trim();
    if (command.Equals("quit", StringComparison.OrdinalIgnoreCase)) break;
    if (!command.Equals("read", StringComparison.OrdinalIgnoreCase)) continue;
    try
    {
        computer.Accept(visitor);
        stdout.WriteLine(JsonSerializer.Serialize(Snapshot.Read(computer)));
    }
    catch (Exception ex)
    {
        stdout.WriteLine(JsonSerializer.Serialize(new { error = ex.Message }));
    }
    stdout.Flush();
}

computer.Close();

internal sealed class UpdateVisitor : IVisitor
{
    public void VisitComputer(IComputer computer) => computer.Traverse(this);

    public void VisitHardware(IHardware hardware)
    {
        hardware.Update();
        foreach (var sub in hardware.SubHardware) sub.Accept(this);
    }

    public void VisitSensor(ISensor sensor) { }
    public void VisitParameter(IParameter parameter) { }
}

internal static class Snapshot
{
    public static object Read(Computer computer)
    {
        var hardware = Flatten(computer.Hardware).ToArray();
        var cpu = hardware.FirstOrDefault(h => h.HardwareType == HardwareType.Cpu);
        var gpu = hardware.Where(IsGpu).OrderByDescending(GpuScore).FirstOrDefault();
        var fans = hardware
            .SelectMany(h => h.Sensors)
            .Where(s => s.SensorType == SensorType.Fan && s.Value is > 0)
            .Select(s => new { name = $"{s.Hardware.Name} {s.Name}".Trim(), rpm = Math.Round(s.Value ?? 0) })
            .ToArray();

        var cpuSensors = cpu?.Sensors ?? Array.Empty<ISensor>();
        var gpuSensors = gpu?.Sensors ?? Array.Empty<ISensor>();
        var cpuTemp = Pick(cpuSensors, SensorType.Temperature, CpuTemperatureScore);
        var cpuLoad = Pick(cpuSensors, SensorType.Load, CpuLoadScore);
        var cpuPower = Pick(cpuSensors, SensorType.Power, CpuPowerScore);
        var gpuTemp = Pick(gpuSensors, SensorType.Temperature, GpuTemperatureScore);
        var gpuHotspot = Pick(gpuSensors, SensorType.Temperature, GpuHotspotScore);
        var gpuLoad = Pick(gpuSensors, SensorType.Load, GpuLoadScore);
        var gpuPower = Pick(gpuSensors, SensorType.Power, GpuPowerScore);
        var gpuFan = Pick(gpuSensors, SensorType.Fan, GpuFanScore);
        var gpuFanPercent = Pick(gpuSensors, SensorType.Control, GpuFanScore);

        return new
        {
            cpu = new
            {
                name = cpu?.Name ?? "",
                tempC = Round(cpuTemp),
                loadPercent = Round(cpuLoad),
                powerW = Round(cpuPower),
                cores = Environment.ProcessorCount,
            },
            gpu = new
            {
                name = gpu?.Name ?? "",
                tempC = Round(gpuTemp),
                hotspotTempC = Round(gpuHotspot),
                loadPercent = Round(gpuLoad),
                powerW = Round(gpuPower),
                fanRpm = Round(gpuFan),
                fanPercent = Round(gpuFanPercent),
                memoryUsedPercent = Round(Pick(gpuSensors, SensorType.Load, n => n.Contains("Memory", StringComparison.OrdinalIgnoreCase) ? 100 : 0)),
            },
            fans,
        };
    }

    private static IEnumerable<IHardware> Flatten(IEnumerable<IHardware> source)
    {
        foreach (var item in source)
        {
            yield return item;
            foreach (var child in Flatten(item.SubHardware)) yield return child;
        }
    }

    private static bool IsGpu(IHardware hardware) =>
        hardware.HardwareType is HardwareType.GpuNvidia or HardwareType.GpuAmd or HardwareType.GpuIntel;

    private static int GpuScore(IHardware hardware) => hardware.HardwareType switch
    {
        HardwareType.GpuNvidia => 300,
        HardwareType.GpuAmd => 250,
        HardwareType.GpuIntel => 100,
        _ => 0,
    };

    private static double? Pick(IEnumerable<ISensor> sensors, SensorType type, Func<string, int> score)
    {
        return sensors
            .Where(s => s.SensorType == type && s.Value.HasValue && s.Value.Value > 0)
            .OrderByDescending(s => score(s.Name))
            .ThenByDescending(s => s.Value)
            .Select(s => (double?)s.Value)
            .FirstOrDefault();
    }

    private static double Round(double? value) => value.HasValue ? Math.Round(value.Value, 1) : 0;

    private static int CpuTemperatureScore(string name)
    {
        if (name.Contains("Package", StringComparison.OrdinalIgnoreCase)) return 100;
        if (name.Contains("Tctl", StringComparison.OrdinalIgnoreCase)) return 95;
        if (name.Contains("Tdie", StringComparison.OrdinalIgnoreCase)) return 90;
        if (name.Contains("CPU", StringComparison.OrdinalIgnoreCase)) return 80;
        if (name.Contains("Core", StringComparison.OrdinalIgnoreCase)) return 50;
        return 0;
    }

    private static int CpuLoadScore(string name)
    {
        if (name.Equals("CPU Total", StringComparison.OrdinalIgnoreCase)) return 100;
        if (name.Contains("Total", StringComparison.OrdinalIgnoreCase)) return 90;
        if (name.Contains("CPU", StringComparison.OrdinalIgnoreCase)) return 50;
        return 0;
    }

    private static int CpuPowerScore(string name)
    {
        if (name.Contains("Package", StringComparison.OrdinalIgnoreCase)) return 100;
        if (name.Contains("CPU", StringComparison.OrdinalIgnoreCase)) return 70;
        return 0;
    }

    private static int GpuTemperatureScore(string name)
    {
        if (name.Contains("Hotspot", StringComparison.OrdinalIgnoreCase)) return 0;
        if (name.Contains("Core", StringComparison.OrdinalIgnoreCase)) return 100;
        if (name.Contains("GPU", StringComparison.OrdinalIgnoreCase)) return 80;
        return 0;
    }

    private static int GpuHotspotScore(string name) =>
        name.Contains("Hotspot", StringComparison.OrdinalIgnoreCase) ? 100 : 0;

    private static int GpuLoadScore(string name)
    {
        if (name.Contains("Core", StringComparison.OrdinalIgnoreCase)) return 100;
        if (name.Contains("GPU", StringComparison.OrdinalIgnoreCase)) return 80;
        return 0;
    }

    private static int GpuPowerScore(string name)
    {
        if (name.Contains("Package", StringComparison.OrdinalIgnoreCase)) return 100;
        if (name.Contains("GPU", StringComparison.OrdinalIgnoreCase)) return 80;
        return 0;
    }

    private static int GpuFanScore(string name) =>
        name.Contains("GPU", StringComparison.OrdinalIgnoreCase) || name.Contains("Fan", StringComparison.OrdinalIgnoreCase) ? 100 : 0;
}
